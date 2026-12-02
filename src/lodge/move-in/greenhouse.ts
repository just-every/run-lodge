import { canonicalJson, sha256, type ImportMapping, type SourceBundle, type SourceRecord, type TargetEffect } from '../../modules/import-kit/src/d1/index'
import type { Json, MappingResult } from '../../modules/import-kit/src/types'
import { readFileSource, ReaderError } from '../../modules/import-kit/src/readers/index'
import { bytesToBase64, Fault, requireThat, type Data } from '../core/types'
import { MAX_DOCUMENT_BYTES } from '../records/documents'
import { readZip } from './zip'

export const GREENHOUSE = 'greenhouse'
export const GREENHOUSE_MAPPING = 'greenhouse-harvest-v3-1'

const CORE = ['jobs', 'candidates', 'applications']
const HISTORY = new Set([
  'ai-opt-out-statuses', 'application-stages', 'applied-candidate-tags', 'approval-flows', 'approvers', 'candidate-attribute-types',
  'candidate-educations', 'candidate-employments', 'candidate-tags', 'close-reasons', 'custom-fields', 'custom-field-options',
  'demographic-answer-options', 'demographic-answers', 'demographic-question-sets', 'demographic-questions', 'departments', 'eeoc',
  'interview-kits', 'interviewers', 'interviews', 'job-candidate-attributes', 'job-hiring-managers', 'job-interview-stages', 'job-interviews',
  'job-notes', 'job-owners', 'job-posts', 'notes', 'offers', 'offices', 'openings', 'prospect-details', 'prospect-pools',
  'prospect-pool-stages', 'referrers', 'rejection-details', 'rejection-reasons', 'scorecard-candidate-attributes',
  'scorecard-question-answers', 'scorecard-questions', 'scorecards', 'sources', 'user-emails', 'user-job-permissions', 'user-roles',
])
const MEDIA: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rtf: 'application/rtf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
}
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/
const nativeId = (kind: string, id: unknown) => `greenhouse:${kind}:${id}`
const numericId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
const object = (value: Json): Data | null => value && typeof value === 'object' && !Array.isArray(value) ? value : null
const string = (v: unknown) => typeof v === 'string' ? v : ''
const primary = (values: unknown) => Array.isArray(values) ? string(values[0]?.value) : ''

// Compare decimal values as digits and a power of ten, so e.g. 1.20e2 and 120
// agree without allowing JSON.parse to silently round a salary or source key.
function decimal(value: string) {
  const [mantissa, exponent = '0'] = value.toLowerCase().split('e')
  const [whole, fraction = ''] = mantissa.replace(/^-/, '').split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) return '0'
  const significant = digits.replace(/0+$/, '')
  const power = Number(exponent) - fraction.length + digits.length - significant.length
  return (mantissa.startsWith('-') ? '-' : '') + significant + 'e' + power
}

function roundedRows(json: string, filename: string) {
  const rounded = new WeakSet<object>()
  const roundedId = new WeakSet<object>()
  let rows: unknown[]
  try {
    rows = JSON.parse(json, function (key, value, context?: { source?: string }) {
      if (typeof value === 'number') {
        const source = context?.source
        if (!source) throw new Error('Number source unavailable')
        if (!Number.isFinite(value) || (source !== String(value) && decimal(source) !== decimal(String(value)))) {
          rounded.add(this)
          if (key === 'id') roundedId.add(this)
        }
      } else if (value && typeof value === 'object' && rounded.has(value)) rounded.add(this)
      return value
    })
  } catch { throw new Fault(400, `Cannot read the exact JSON values in ${filename}`) }
  const ids = new Map<number, number | null>()
  rows.forEach((row, index) => {
    if (row && typeof row === 'object' && rounded.has(row)) {
      const id = 'id' in row ? row.id : null
      ids.set(index + 1, numericId(id) && !roundedId.has(row) ? id : null)
    }
  })
  return ids
}

interface Area { input: number; carried: number; notCarried: number }
interface Disposition { kind: string; sourceId: string | null; file: string; row?: number; reason: string }

export async function buildGreenhouse(filename: string, zip: Uint8Array, retentionDays: number) {
  requireThat(zip.length <= 20_000_000, 'Harvest packages may be at most 20 MB', 413)
  const entries = await readZip(zip)
  const entriesByName = new Map(entries.map(entry => [entry.name, entry]))
  requireThat(entriesByName.size === entries.length, 'The Harvest ZIP has repeated file names; include each file once')
  for (const kind of CORE) requireThat(entriesByName.has(kind + '.json'), `Include ${kind}.json in the Harvest ZIP (use [] for an empty endpoint)`)

  const source: SourceBundle = { records: [], artifacts: [], diagnostics: [] }
  const areas: Record<string, Area> = Object.create(null)
  const notCarried: Disposition[] = []
  const mapped = new Map<SourceRecord, MappingResult>()
  const groups = new Map<string, Map<number, SourceRecord[]>>()
  const area = (kind: string) => areas[kind] ??= { input: 0, carried: 0, notCarried: 0 }
  const seenFiles = new Set<string>()
  const warn = (record: SourceRecord, code: string, message: string, field?: string) => {
    const { kind, sourceId, location } = record
    source.diagnostics.push({ severity: 'warning', kind, sourceId, location, code, message, ...(field ? { field } : {}) })
  }
  const reject = (record: SourceRecord, reason: string) => {
    const { kind, location, payload } = record
    area(kind).notCarried++
    const id = object(payload)?.id
    notCarried.push({ kind, sourceId: numericId(id) ? String(id) : null, file: location.artifact, row: location.row, reason })
    // Set-aside rows never claim the provider identity of a future corrected row.
    record.sourceId = `rejected-${location.row ?? 0}-${record.payloadHash}`
    mapped.set(record, { effects: [], rejection: reason })
  }

  for (const entry of entries) {
    if (/^attachments\/[1-9]\d*$/.test(entry.name)) continue
    const match = /^([a-z][a-z0-9_-]*)\.json$/.exec(entry.name)
    requireThat(match, 'Use endpoint-name.json files and attachments/<numeric Harvest id> in the ZIP root')
    const kind = match[1].replaceAll('_', '-')
    requireThat(!groups.has(kind), `The Harvest ZIP contains two files for the same endpoint: ${kind}`)
    const json = new TextDecoder().decode(entry.bytes)
    requireThat(json.trimStart().startsWith('['), `${entry.name} must contain a Harvest response array`)
    const group = new Map<number, SourceRecord[]>()
    groups.set(kind, group)
    const rounded = roundedRows(json, entry.name)
    const links = new Map<number, string[]>()
    const temporaryFields = kind === 'attachments' ? ['url'] : kind === 'interview-media' ? ['video_url', 'transcript_url'] : []
    let parsed: SourceBundle
    try {
      parsed = await readFileSource({
        name: entry.name, namespace: GREENHOUSE, format: 'json', credentials: 'remove', bytes: entry.bytes,
        parse(value, index) {
          const row = object(value)
          const id = rounded.has(index + 1) ? rounded.get(index + 1) : row?.id
          const sourceId = numericId(id) ? String(id) : `row-${index + 1}`
          const fields = temporaryFields.filter(field => row && string(row[field]))
          if (fields.length) links.set(index + 1, fields)
          if (rounded.has(index + 1)) return { kind, sourceId, payload: { id: id ?? null } }
          if (!fields.length) return { kind, sourceId, payload: value }
          const payload = { ...row }
          for (const field of fields) delete payload[field]
          return { kind, sourceId, payload }
        },
      })
    } catch (error) {
      if (error instanceof ReaderError) throw new Fault(400, `Cannot read ${entry.name}: ${error.code}${error.diagnostics[0]?.location?.row ? ` (row ${error.diagnostics[0].location.row})` : ''}`)
      throw error
    }
    if (links.size) parsed.artifacts[0].original = { status: 'unavailable', reason: 'credentials-removed' }
    source.artifacts.push(...parsed.artifacts)
    // The adapter reconciles duplicates after reading each endpoint.
    source.diagnostics.push(...parsed.diagnostics.filter(d => d.code !== 'DUPLICATE_SOURCE' && d.code !== 'DUPLICATE_SOURCE_CONFLICT'))
    area(kind).input = parsed.records.length
    for (const record of parsed.records) {
      source.records.push(record)
      const position = record.location.row!
      for (const field of links.get(position) ?? []) warn(record, 'DOWNLOAD_URL_OMITTED', 'This temporary Greenhouse download link was omitted.', '/' + field)
      const id = object(record.payload)?.id
      if (rounded.has(position)) reject(record, 'A numeric field exceeds exact JSON number precision in Lodge')
      if (!numericId(id)) {
        if (!mapped.has(record)) reject(record, 'Record must be an object with a positive, safe integer Harvest id')
        continue
      }
      const copies = group.get(id) ?? []
      copies.push(record)
      group.set(id, copies)
    }
  }

  // Index valid identities before resolving relationships. Identical page overlap
  // collapses, while every version of an ambiguous identity is reported.
  const records = new Map<string, Map<number, SourceRecord>>()
  for (const [kind, group] of groups) {
    const selected = new Map<number, SourceRecord>()
    records.set(kind, selected)
    for (const [id, copies] of group) {
      if (copies.some(row => mapped.has(row) || row.payloadHash !== copies[0].payloadHash)) {
        for (const row of copies) if (!mapped.has(row)) reject(row, 'Conflicting rows share this Harvest id; export it again with one authoritative version')
        continue
      }
      selected.set(id, copies[0])
      for (const row of copies.slice(1)) reject(row, 'Identical repeat of the same Harvest id; the first row represents it')
    }
  }
  const lookup = (kind: string, id: unknown) => numericId(id) ? records.get(kind)?.get(id) : undefined
  const rowOf = (kind: string, id: unknown) => object(lookup(kind, id)?.payload ?? null)
  const stages = new Map<number, Data[]>()
  for (const record of records.get('job-interview-stages')?.values() ?? []) {
    const row = object(record.payload)!
    if (!lookup('jobs', row.job_id)) continue
    const list = stages.get(row.job_id) ?? []
    list.push(row)
    stages.set(row.job_id, list)
  }
  for (const list of stages.values()) list.sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)

  const applicationCandidate = new Map<number, number>()
  for (const [id, record] of records.get('applications')!) {
    const row = object(record.payload)!
    if (!lookup('candidates', row.candidate_id)) {
      reject(record, `Candidate ${row.candidate_id ?? '(none)'} is unavailable in the snapshot`)
    } else if (!(row.prospect === true && row.job_id == null) && !lookup('jobs', row.job_id)) {
      reject(record, `Job ${row.job_id ?? '(none)'} is unavailable in the snapshot`)
    } else applicationCandidate.set(id, row.candidate_id)
  }

  for (const [kind, selected] of records) {
    for (const [id, record] of selected) {
      if (mapped.has(record)) continue
      const row = object(record.payload)!
      const imported = { source: GREENHOUSE, sourceId: String(id), file: record.location.artifact, row: record.location.row!, mappingVersion: GREENHOUSE_MAPPING }
      const effect = (targetKind: string, targetId: string, value: Data): TargetEffect => ({ targetKind, targetId, value: { ...value, id: targetId, imported } })
      const candidate = kind === 'candidates' ? id : row.candidate_id ?? applicationCandidate.get(row.application_id)
      const application = kind === 'applications' ? id : row.application_id
      const job = kind === 'jobs' ? id : row.job_id ?? rowOf('applications', application)?.job_id
      if (kind !== 'attachments') {
        for (const [field, endpoint] of [['candidate_id', 'candidates'], ['application_id', 'applications'], ['job_id', 'jobs']]) {
          const ref = row[field]
          const referenced = lookup(endpoint, ref)
          if (ref != null && (!referenced || mapped.get(referenced)?.rejection)) {
            warn(record, 'REFERENCE_UNAVAILABLE', `The reference to ${endpoint} is preserved but could not be linked to a carried record`, '/' + field)
          }
        }
      }
      const applicationRow = rowOf('applications', application)
      const owner = applicationCandidate.get(application)
      const conflictingPerson = owner !== undefined && row.candidate_id != null && owner !== row.candidate_id
      const conflictingJob = applicationRow && row.job_id != null && applicationRow.job_id !== row.job_id
      const conflicting = conflictingPerson || conflictingJob
      if (conflicting && kind !== 'attachments') warn(record, 'REFERENCE_MISMATCH', 'The application belongs to a different candidate or job. Source fields are preserved without native links.', '/application_id')
      const refs = {
        candidate: !conflicting && lookup('candidates', candidate) ? nativeId('candidate', candidate) : null,
        application: !conflicting && owner !== undefined && applicationRow?.job_id != null ? nativeId('application', application) : null,
        vacancy: !conflicting && lookup('jobs', job) ? nativeId('job', job) : null,
      }
      const historical = effect('greenhouse-record', nativeId(kind, id), { kind, ...refs, data: row })
      let native: TargetEffect | undefined
      if (kind === 'jobs') {
        native = effect('vacancy', refs.vacancy!, {
          title: string(row.name) || '(name unavailable)', description: '', sourceState: string(row.status), confidential: row.confidential === true,
          department: string(rowOf('departments', row.department_id)?.name), location: Array.isArray(row.office_ids) ? row.office_ids.map((office: unknown) => rowOf('offices', office)?.name).filter(Boolean).join(', ') : '',
          compensation: null, headcount: null, manager: '', status: 'imported', createdAt: string(row.created_at),
          stages: (stages.get(id) ?? []).map(stage => ({ id: String(stage.id), name: string(stage.name), sourceActive: stage.active === true })),
          rubrics: [], plan: [], hires: 0,
        })
      } else if (kind === 'candidates') {
        const contact = primary(row.email_addresses).trim()
        const activity = string(row.last_activity_at) || string(row.created_at)
        const expiry = new Date(Date.parse(activity) + retentionDays * 86_400_000)
        if (contact && !EMAIL.test(contact)) warn(record, 'CONTACT_FORMAT', 'Email is preserved in the source record but cannot be used as a Lodge address', '/email_addresses/0')
        if (!Number.isFinite(+expiry)) warn(record, 'RETENTION_DATE_UNAVAILABLE', 'No usable activity or creation timestamp to calculate a review date', '/last_activity_at')
        native = effect('candidate', refs.candidate!, {
          name: [row.first_name, row.last_name].filter(v => typeof v === 'string' && v).join(' ') || '(name unavailable)',
          email: EMAIL.test(contact) ? contact.toLowerCase() : '', phone: primary(row.phone_numbers), location: primary(row.addresses),
          headline: string(row.title), skills: '', source: 'Greenhouse import', private: row.private === true, createdAt: string(row.created_at),
          consent: { basis: 'imported', talentPool: false, sourceCanEmail: row.can_email === true, at: activity, recordedBy: 'import' },
          retainUntil: Number.isFinite(+expiry) ? expiry.toISOString().slice(0, 10) : null,
        })
      } else if (kind === 'applications' && refs.application) {
        const stage = rowOf('job-interview-stages', row.job_interview_stage_id)
        const matchingStage = stage?.job_id === row.job_id ? stage : null
        const reason = rowOf('rejection-reasons', row.rejection_reason_id)
        const attribution = rowOf('sources', row.source_id)
        if (row.job_interview_stage_id != null && !matchingStage) warn(record, 'STAGE_UNAVAILABLE', 'The job stage definition is missing or belongs to a different job', '/job_interview_stage_id')
        native = effect('application', refs.application, {
          candidate: refs.candidate, vacancy: refs.vacancy, stage: matchingStage ? String(matchingStage.id) : '', sourceStage: string(row.stage_name) || string(matchingStage?.name),
          status: 'imported', outcome: row.status === 'in_process' ? 'open-in-source' : string(row.status), sourceStatus: string(row.status),
          disqualificationReason: string(reason?.name), disqualifiedAt: string(row.rejected_at),
          source: string(attribution?.name) || 'Greenhouse import', submittedAt: string(row.created_at), rubricVersion: null, reviewers: [], feedbackReleased: false,
        })
      } else if (kind === 'users') {
        native = effect('source-member', nativeId('user', id), {
          name: string(row.name), sourceRole: row.site_admin === true ? 'Site Admin' : '', sourceActive: row.deactivated === false,
        })
      } else if (kind === 'attachments') {
        const path = 'attachments/' + id
        const file = entriesByName.get(path)
        if (file) seenFiles.add(path)
        const issue = !refs.candidate || (row.application_id != null && owner !== candidate)
          ? 'The attachment does not resolve to its candidate and application in the snapshot'
          : !file ? 'Original bytes were not supplied; a temporary Greenhouse link cannot replace the file'
          : !file.bytes.length ? 'The supplied attachment is empty'
          : file.bytes.length > MAX_DOCUMENT_BYTES ? 'The supplied attachment exceeds Lodge’s 1 MB file limit'
          : !string(row.filename) ? 'The attachment has no filename' : null
        if (issue) { reject(record, issue); continue }
        const digest = sha256(file!.bytes)
        const base64 = bytesToBase64(file!.bytes)
        const mediaType = MEDIA[string(row.filename).split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream'
        native = effect('document', nativeId('attachment', id), {
          candidate: refs.candidate, application: refs.application, name: row.filename, mediaType, size: file!.bytes.length, sha256: digest,
          kind: row.type === 'resume' ? 'resume' : row.type === 'cover_letter' ? 'cover-letter' : 'other',
          restricted: true, source: 'Greenhouse import', addedAt: string(row.created_at),
        })
        native.attachment = { base64, sha256: digest, mediaType }
      } else if (kind !== 'applications' && !HISTORY.has(kind)) {
        reject(record, 'This Harvest endpoint is not supported by Lodge')
        continue
      }
      const effects = native ? [native, historical] : [historical]
      mapped.set(record, { effects })
      area(kind).carried++
    }
  }

  for (const entry of entries) {
    if (!entry.name.startsWith('attachments/') || seenFiles.has(entry.name)) continue
    const digest = sha256(entry.bytes)
    const record: SourceRecord = { namespace: GREENHOUSE, kind: 'orphan-attachment-files', sourceId: entry.name, payload: { size: entry.bytes.length }, payloadHash: sha256(canonicalJson({ size: entry.bytes.length })), artifactHash: digest, location: { artifact: entry.name } }
    source.artifacts.push({ name: entry.name, sha256: digest, size: entry.bytes.length, original: { status: 'unavailable', reason: 'not-supplied' } })
    source.records.push(record)
    area(record.kind).input++
    reject(record, 'The supplied file has no unambiguous attachment row in attachments.json')
    record.sourceId = entry.name
  }

  requireThat(source.records.length > 0, 'The Harvest ZIP has no records')
  // Each batch publishes dependencies before the records that refer to them.
  const order = (kind: string) => CORE.includes(kind) ? CORE.indexOf(kind) : CORE.length
  source.records.sort((a, b) => order(a.kind) - order(b.kind))
  const mappings = new Map([...mapped].map(([r, result]) => [canonicalJson([r.kind, r.sourceId]), result]))
  const mapping: ImportMapping = { version: GREENHOUSE_MAPPING, map: r => mappings.get(canonicalJson([r.kind, r.sourceId]))! }
  return { source, mapping, report: { package: { name: filename, files: entries.length, bytes: zip.length }, areas, notCarried } }
}
