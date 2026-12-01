import { sha256, type ImportMapping, type SourceArtifact, type SourceBundle, type SourceRecord, type TargetEffect } from '../../modules/import-kit/src/d1/index'
import { readFileSource } from '../../modules/import-kit/src/readers/file'
import { bytesToBase64, requireThat, type Data } from '../core/types'
import { mediaType, type Report } from './workable'
import { readZip, type ZipEntry } from './zip'

export const NAMESPACE = 'greenhouse'
export const MAPPING_VERSION = 'greenhouse-harvest-v3-1'

const TABLES = {
  job: { name: 'jobs.json', mapped: ['id', 'name', 'status', 'confidential', 'requisition_id', 'created_at'] },
  candidate: { name: 'candidates.json', mapped: ['id', 'first_name', 'last_name', 'email_addresses', 'phone_numbers', 'addresses', 'title', 'company', 'private', 'created_at', 'last_activity_at'] },
  application: { name: 'applications.json', mapped: ['id', 'candidate_id', 'job_id', 'prospect', 'stage_id', 'job_interview_stage_id', 'stage_name', 'status', 'rejection_reason_id', 'rejected_at', 'created_at', 'source_id'] },
  'job-interview-stage': { name: 'job_interview_stages.json', mapped: ['id', 'job_id', 'name', 'sort_order'] },
  'application-stage': { name: 'application_stages.json', mapped: ['id', 'application_id', 'job_interview_stage_id', 'entered_at', 'exited_at', 'current'] },
  resume: { name: 'attachments.json', mapped: ['id', 'type', 'filename', 'url', 'application_id', 'candidate_id', 'created_at'] },
  scorecard: { name: 'scorecards.json', mapped: ['id', 'application_id', 'candidate_id', 'candidate_rating', 'notes', 'private_notes', 'public_notes', 'status', 'interviewer_id', 'submitter_id', 'interview_kit_id', 'interviewed_at', 'created_at', 'submitted_at'] },
}
const REQUIRED = ['job', 'candidate', 'application']
const str = (value: unknown) => typeof value === 'string' ? value : ''
const object = (value: unknown): Data | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : undefined
const sourceId = (value: unknown) => {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : str(value)
  return /^[1-9][0-9]{0,29}$/.test(id) ? id : ''
}
const nativeId = (kind: string, id: string) => `greenhouse:${kind}:${id}`
const contact = (values: unknown) => Array.isArray(values) ? values.map(value => str(object(value)?.value)).find(Boolean) ?? '' : ''
const candidateName = (row: Data) => [str(row.first_name), str(row.last_name)].filter(Boolean).join(' ') || '(no name)'
const safePart = (name: string) => !!name && name !== '.' && name !== '..' && !/[/\\\p{Cc}]/u.test(name)

function original(file: ZipEntry): SourceArtifact & { original: { status: 'available'; base64: string } } {
  return { name: file.name, sha256: sha256(file.bytes), size: file.bytes.length, original: { status: 'available', base64: bytesToBase64(file.bytes) } }
}

/** Read paginated Harvest V3 collections flattened into JSON arrays, with local resume bytes. */
export async function buildGreenhouse(filename: string, zipBytes: Uint8Array, retentionFrom: (timestamp: number) => string) {
  requireThat(zipBytes.length <= 20_000_000, 'Packages may be at most 20 MB', 413)
  const entries = await readZip(zipBytes), files = new Map(entries.map(entry => [entry.name, entry]))
  requireThat(files.size === entries.length, 'The Greenhouse ZIP contains duplicate file paths')
  requireThat(entries.every(e => e.name.split('/').every(safePart)), 'The Greenhouse ZIP contains an invalid file path')
  const report: Report & { journalFields: { file: string; fields: string[] }[] } = {
    package: { name: filename, files: entries.length, bytes: zipBytes.length },
    areas: { job: 0, candidate: 0, application: 0, resume: 0, scorecard: 0 },
    quarantined: [], omitted: [], orphanedAttachments: [], missingAttachments: [], journalFields: [],
    notes: [
      'Jobs and applications are kept as history. Greenhouse users are source attribution only, and email flags grant no permission to contact.',
      'Imported scorecards are visible only to the owner. Source feedback permissions are not mapped.',
      'Openings, standalone tags and custom field definitions, notes, interviews, offers and email history are outside this import.',
    ],
  }
  // Bind even files with no native mapping to the reviewed package.
  const source: SourceBundle & { packageSha256: string } = {
    records: [], artifacts: [], diagnostics: [], packageSha256: sha256(zipBytes),
  }
  const tables = new Map<string, SourceRecord[]>()
  for (const [kind, { name, mapped }] of Object.entries(TABLES)) {
    const entry = files.get(name)
    if (!entry) {
      requireThat(!REQUIRED.includes(kind), `The Greenhouse ZIP needs ${name} at its root`)
      report.omitted.push({ file: name, reason: 'Not supplied in the snapshot' })
      continue
    }
    requireThat(new TextDecoder().decode(entry.bytes).trimStart().startsWith('['), `${name} must contain a JSON array`)
    let hasDownloadLinks = false
    const parsed = await readFileSource({
      name, namespace: NAMESPACE, format: 'json', bytes: entry.bytes, credentials: 'remove',
      parse: (payload, index) => {
        const row = object(payload)
        if (kind === 'resume' && row && Object.hasOwn(row, 'url')) {
          if (row.url != null && row.url !== '') hasDownloadLinks = true
          delete row.url
        }
        return {
          kind: kind === 'resume' && row?.type !== 'resume' ? 'attachment' : kind,
          sourceId: sourceId(row?.id) || `invalid-row-${index + 1}`, payload,
        }
      },
    })
    if (hasDownloadLinks || parsed.artifacts.some(a => a.original?.status === 'unavailable')) {
      report.notes.push(`${name} contained credentials or temporary attachment links. The journal keeps the parsed rows with those values removed.`)
      source.artifacts.push(...parsed.artifacts.map(a => ({ ...a, original: { status: 'unavailable' as const, reason: 'credentials-removed' as const } })))
    } else source.artifacts.push(...parsed.artifacts)
    const journalFields = new Set(parsed.records.flatMap(r => Object.keys(object(r.payload) ?? {}).filter(field => !mapped.includes(field))))
    if (journalFields.size) report.journalFields.push({ file: name, fields: [...journalFields].sort() })
    source.records.push(...parsed.records)
    source.diagnostics.push(...parsed.diagnostics)
    tables.set(kind, parsed.records)
  }

  const rows = (kind: string) => tables.get(kind) ?? []
  const key = (r: SourceRecord) => `${r.location.artifact}:${r.location.row}`
  const effects = new Map<string, TargetEffect | { rejection: string } | { unmapped: { reason: string }[] }>()
  const reject = (record: SourceRecord, reason: string) => {
    report.quarantined.push({ file: record.location.artifact, line: record.location.row, reason })
    effects.set(key(record), { rejection: reason })
  }
  const map = (record: SourceRecord, targetKind: string, value: Data, attachment?: TargetEffect['attachment']) => {
    const id = nativeId(record.kind, record.sourceId)
    effects.set(key(record), {
      targetKind, targetId: id, ...(attachment ? { attachment } : {}),
      value: { ...value, id, imported: { source: NAMESPACE, sourceId: record.sourceId, file: record.location.artifact, row: record.location.row!, mappingVersion: MAPPING_VERSION } },
    })
  }
  const indexed = (kind: string) => new Map(rows(kind).filter(r => sourceId(r.sourceId)).map(r => [r.sourceId, r.payload as Data]))
  const jobs = indexed('job'), candidates = indexed('candidate')
  const applications = new Map<string, Data>()
  const stageDefinitions = indexed('job-interview-stage')
  const jobStages = new Map<string, Map<string, string>>()
  const applicationStages = new Map<string, { id: string; time: number; current: boolean }>()
  const resolvedStages = new Map<string, { id: string; name: string }>()
  const jobsByCandidate = new Map<string, Set<string>>()
  const candidatesWithUnknownJobs = new Set<string>()
  for (const record of rows('application')) {
    const row = object(record.payload)
    if (!row || !sourceId(record.sourceId)) continue
    const job = sourceId(row.job_id), candidate = sourceId(row.candidate_id)
    if (!candidates.has(candidate) || row.prospect === true) continue
    if (!jobs.has(job)) { candidatesWithUnknownJobs.add(candidate); continue }
    applications.set(record.sourceId, row)
    const candidateJobs = jobsByCandidate.get(candidate) ?? new Set<string>()
    candidateJobs.add(job)
    jobsByCandidate.set(candidate, candidateJobs)
  }
  const orderedStages = rows('job-interview-stage').slice().sort((a, b) =>
    (Number(object(a.payload)?.sort_order) || 0) - (Number(object(b.payload)?.sort_order) || 0)
  )
  for (const record of orderedStages) {
    const row = stageDefinitions.get(record.sourceId)
    const job = sourceId(row?.job_id), name = str(row?.name)
    if (!jobs.has(job) || !name) { reject(record, 'Interview stage needs an ID, a name and a job in the snapshot'); continue }
    const stages = jobStages.get(job) ?? new Map<string, string>()
    stages.set('gh-' + record.sourceId, name)
    jobStages.set(job, stages)
    effects.set(key(record), { unmapped: [{ reason: 'Stage definition used on the imported job' }] })
  }
  for (const record of rows('application-stage')) {
    const row = object(record.payload)
    const app = sourceId(row?.application_id), application = applications.get(app)
    const id = sourceId(row?.job_interview_stage_id), stage = stageDefinitions.get(id)
    if (!sourceId(record.sourceId) || !application || !str(stage?.name) || sourceId(stage?.job_id) !== sourceId(application.job_id)) {
      reject(record, 'Stage history needs an imported application and an interview stage from that application’s job')
      continue
    }
    const time = Date.parse(str(row?.entered_at)) || Date.parse(str(row?.exited_at)) || 0
    const current = row?.current === true
    const prior = applicationStages.get(app)
    if (!prior || (current && !prior.current) || (current === prior.current && time > prior.time)) applicationStages.set(app, { id, time, current })
    effects.set(key(record), { unmapped: [{ reason: 'Stage history used to recover the source stage; full history is kept in the journal' }] })
  }
  let unknownStages = 0
  for (const [app, row] of applications) {
    const job = sourceId(row.job_id)
    const definitionId = sourceId(row.job_interview_stage_id)
    const historyId = applicationStages.get(app)?.id ?? ''
    const definition = stageDefinitions.get(definitionId)
    const currentFromJob = sourceId(definition?.job_id) === job ? str(definition?.name) : ''
    const currentFromRow = str(row.stage_name)
    const historicalName = str(stageDefinitions.get(historyId)?.name)
    const name = currentFromJob || currentFromRow || historicalName || 'Unknown stage'
    if (!currentFromJob && !currentFromRow && !historicalName) unknownStages++
    let id = historicalName ? historyId : definitionId || sourceId(row.stage_id)
    if (currentFromJob) id = definitionId
    else if (currentFromRow) id = definition ? '' : definitionId || sourceId(row.stage_id)
    else if (!historicalName && definition) id = ''
    id = 'gh-' + (id || sha256(name).slice(0, 16))
    const stages = jobStages.get(job) ?? new Map<string, string>()
    stages.set(id, name)
    jobStages.set(job, stages)
    resolvedStages.set(app, { id, name })
  }
  if (unknownStages) report.notes.push(`${unknownStages} applications have no readable source stage. Include job_interview_stages.json and application_stages.json to recover stages when available.`)
  if (rows('application-stage').length) report.notes.push('Lodge uses stage history to recover the last known stage. The complete sequence and its timestamps stay in the import journal.')

  for (const record of rows('job')) {
    const row = jobs.get(record.sourceId)
    if (!row) { reject(record, 'Job is missing a valid Greenhouse ID'); continue }
    map(record, 'vacancy', {
      title: str(row.name) || '(untitled job)', department: '', location: '', description: '', manager: '',
      status: 'imported', confidential: row.confidential === true, sourceState: str(row.status),
      sourceRequisition: str(row.requisition_id), createdAt: str(row.created_at), compensation: null, headcount: null,
      stages: [...(jobStages.get(record.sourceId) ?? [])].map(([id, name]) => ({ id, name })), rubrics: [], plan: [], hires: 0,
    })
  }
  if (rows('candidate').length) report.notes.push('Lodge uses the first supplied email address, phone number and postal address. Additional entries, their types and exact source spelling stay in the journal.')
  let undated = 0
  for (const record of rows('candidate')) {
    const row = candidates.get(record.sourceId)
    if (!row) { reject(record, 'Candidate is missing a valid Greenhouse ID'); continue }
    const timestamp = [row.last_activity_at, row.created_at].map(value => Date.parse(str(value))).find(Number.isFinite)
    if (timestamp === undefined) undated++
    const candidateJobs = jobsByCandidate.get(record.sourceId)
    // Candidate rows can be applied before the journal reaches their applications.
    const confidentialOnly = candidateJobs
      ? [...candidateJobs].every(job => jobs.get(job)?.confidential === true)
      : candidatesWithUnknownJobs.has(record.sourceId)
    map(record, 'candidate', {
      name: candidateName(row), email: contact(row.email_addresses).trim().toLowerCase(),
      phone: contact(row.phone_numbers), location: contact(row.addresses),
      headline: [str(row.title), str(row.company)].filter(Boolean).join(' · '), skills: '', private: row.private === true || confidentialOnly,
      source: 'Greenhouse import', createdAt: str(row.created_at), retainUntil: timestamp === undefined ? null : retentionFrom(timestamp),
      consent: { basis: 'imported', talentPool: false, at: str(row.created_at), recordedBy: 'import' },
    })
  }
  if (candidatesWithUnknownJobs.size) report.notes.push('A candidate whose applications refer only to missing jobs is kept private.')
  if (undated) report.notes.push(`${undated} candidate records have no readable activity or creation date. Review their retention dates after import.`)
  for (const record of rows('application')) {
    const row = object(record.payload)
    if (!row || !sourceId(record.sourceId)) { reject(record, 'Application is missing a valid Greenhouse ID'); continue }
    if (row.prospect === true) { reject(record, 'Prospect applications are outside this import'); continue }
    if (!applications.has(record.sourceId)) { reject(record, 'Application refers to a job or candidate missing from the snapshot'); continue }
    const status = str(row.status).toLowerCase()
    const stage = resolvedStages.get(record.sourceId)!
    map(record, 'application', {
      candidate: nativeId('candidate', sourceId(row.candidate_id)), vacancy: nativeId('job', sourceId(row.job_id)),
      stage: stage.id, sourceStage: stage.name, status: 'imported', sourceStatus: status,
      outcome: ['in_process', 'active'].includes(status) ? 'open-in-source' : status || 'unknown',
      sourceRejectionReasonId: sourceId(row.rejection_reason_id), disqualifiedAt: str(row.rejected_at),
      submittedAt: str(row.created_at), source: 'Greenhouse', sourceRef: sourceId(row.source_id),
      rubricVersion: null, reviewers: [], feedbackReleased: false,
    })
  }

  const claimed = new Set<string>()
  for (const record of rows('resume')) {
    const row = object(record.payload)
    if (record.kind === 'attachment') {
      const reason = row ? 'Only resume attachments are carried over' : 'Attachment row must be a JSON object'
      if (row) {
        report.omitted.push({ file: `${record.location.artifact} row ${record.location.row}`, reason })
        effects.set(key(record), { unmapped: [{ reason }] })
      } else reject(record, reason)
      continue
    }
    const name = str(row?.filename)
    if (!row || !sourceId(record.sourceId) || !safePart(name)) { reject(record, 'Resume needs a valid Greenhouse ID and filename'); continue }
    const app = sourceId(row.application_id), application = applications.get(app)
    const candidate = sourceId(row.candidate_id ?? application?.candidate_id)
    if (!candidates.has(candidate) || (row.application_id != null && (!application || candidate !== sourceId(application.candidate_id)))) {
      reject(record, 'Resume does not match an imported candidate and, when supplied, their application')
      continue
    }
    const path = `resumes/${record.sourceId}/${name}`, file = files.get(path)
    if (!file) {
      report.missingAttachments.push({ candidate, name: candidateName(candidates.get(candidate)!), file: path })
      reject(record, 'Resume bytes are missing from the ZIP')
      continue
    }
    claimed.add(path)
    if (!file.bytes.length || file.bytes.length > 1_000_000) { reject(record, 'Resume must contain between 1 byte and 1 MB'); continue }
    const artifact = original(file), type = mediaType(name)
    if (!source.artifacts.some(a => a.name === path)) source.artifacts.push(artifact)
    map(record, 'document', {
      candidate: nativeId('candidate', candidate), application: application ? nativeId('application', app) : null,
      name, mediaType: type, sha256: artifact.sha256, size: artifact.size, kind: 'resume', restricted: false,
      source: 'Greenhouse import', addedAt: str(row.created_at),
    }, { base64: artifact.original.base64, mediaType: type, sha256: artifact.sha256 })
  }
  for (const record of rows('scorecard')) {
    const row = object(record.payload)
    if (!row || !sourceId(record.sourceId)) { reject(record, 'Scorecard is missing a valid Greenhouse ID'); continue }
    const app = sourceId(row.application_id), application = applications.get(app)
    if (!application) { reject(record, 'Scorecard refers to an application missing from the import'); continue }
    if (row.candidate_id != null && sourceId(row.candidate_id) !== sourceId(application.candidate_id)) {
      reject(record, 'Scorecard candidate does not match its application')
      continue
    }
    map(record, 'imported-rating', {
      application: nativeId('application', app), candidate: nativeId('candidate', sourceId(application.candidate_id)),
      stage: resolvedStages.get(app)!.name, verdict: str(row.candidate_rating), scoreCard: str(row.notes),
      privateNotes: str(row.private_notes), publicNotes: str(row.public_notes), sourceStatus: str(row.status),
      sourceMember: sourceId(row.interviewer_id), sourceSubmitter: sourceId(row.submitter_id), sourceInterviewKit: sourceId(row.interview_kit_id),
      interviewedAt: str(row.interviewed_at), createdAt: str(row.created_at), submittedAt: str(row.submitted_at),
    })
  }

  const tableNames = new Set(Object.values(TABLES).map(table => table.name))
  for (const entry of entries) {
    if (entry.name.startsWith('resumes/')) {
      if (!claimed.has(entry.name)) report.orphanedAttachments.push(entry.name)
    } else if (!tableNames.has(entry.name)) report.omitted.push({ file: entry.name, reason: 'Outside the supported Greenhouse collections and resume paths' })
  }
  for (const record of source.records) report.areas[record.kind] = (report.areas[record.kind] ?? 0) + 1

  const mapping: ImportMapping = { version: MAPPING_VERSION, map: record => {
    const effect = effects.get(key(record))!
    return 'targetKind' in effect ? { effects: [effect] } : { effects: [], ...effect }
  } }
  return { source, mapping, report }
}
