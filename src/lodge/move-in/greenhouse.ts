import { canonicalJson, sha256, type SourceBundle, type TargetEffect } from '../../modules/import-kit/src/d1/index'
import { bytesToBase64, requireThat, type Data } from '../core/types'
import { parseCsv, type CsvRow } from './csv'
import type { Built, Report } from './types'
import { readZip } from './zip'

export const NAMESPACE = 'greenhouse'
export const MAPPING_VERSION = 'greenhouse-bic-s3-1'

// Column names follow Greenhouse's BIC Recruiting schema. Export columns can
// grow over time. Read by header and require the keys used to scope and join.
const REQUIRED = {
  organizations: ['id', 'name'],
  jobs: ['id', 'organization_id', 'name', 'confidential'],
  candidates: ['id', 'organization_id', 'first_name', 'last_name', 'private'],
  applications: ['id', 'organization_id', 'candidate_id', 'status', 'prospect'],
  applications_jobs: ['application_id', 'job_id', 'organization_id'],
} as const
const OPTIONAL = {
  jobs_stages: ['job_id', 'stage_id', 'order', 'name', 'organization_id'],
  sources: ['id', 'name', 'organization_id'],
  rejection_reasons: ['id', 'name', 'organization_id'],
  candidate_email_addresses: ['candidate_id', 'value', 'organization_id'],
  candidate_phone_numbers: ['candidate_id', 'value', 'organization_id'],
} as const
const TABLES = { ...REQUIRED, ...OPTIONAL }
type TableName = keyof typeof TABLES
type Artifact = SourceBundle['artifacts'][number]
type Row = CsvRow & { artifact: Artifact }

const isId = (value: string | undefined) => !!value && /^[1-9][0-9]{0,18}$/.test(value)
const OUTCOMES = new Map([['active', 'open-in-source'], ['rejected', 'disqualified'], ['hired', 'hired']])
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/

// BIC writes UTC timestamps without an offset. Validate the calendar date
// before normalizing, since JavaScript otherwise rolls dates like Feb 30 over.
function utc(value: string | undefined) {
  if (!value) return ''
  const parts = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?$/.exec(value)
  if (!parts) return ''
  const iso = parts[1] + 'T' + parts[2] + '.' + (parts[3] ?? '').padEnd(3, '0').slice(0, 3) + 'Z'
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString() === iso ? iso : ''
}

export async function buildGreenhouse(filename: string, bytes: Uint8Array, retentionDays: number): Promise<Built> {
  requireThat(bytes.length <= 20_000_000, 'Packages may be at most 20 MB in this release', 413)
  const entries = await readZip(bytes)
  const report: Report = {
    package: { name: filename, files: entries.length, bytes: bytes.length },
    areas: {}, quarantined: [], omitted: [], orphanedAttachments: [], missingAttachments: [],
    notes: ['Greenhouse records stay in history. The export grants no Lodge access or permission to contact.'],
  }
  const source: SourceBundle = { records: [], artifacts: [], diagnostics: [] }
  const tables = new Map<TableName, Row[]>()
  for (const entry of entries) {
    const basename = entry.name.split('/').at(-1)!
    const table = basename.replace(/\.csv$/i, '') as TableName
    if (!/\.csv$/i.test(basename) || !Object.hasOwn(TABLES, table)) {
      report.omitted.push({ file: entry.name, reason: 'Outside the Greenhouse CSV mapping' })
      continue
    }

    requireThat(!tables.has(table), 'Use one Greenhouse snapshot: more than one ' + basename + ' was found')
    let contents: string
    try { contents = new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes) }
    catch { requireThat(false, basename + ' is not valid UTF-8') }
    const parsed = parseCsv(contents)
    requireThat(!parsed.error, basename + ': ' + parsed.error)
    requireThat(new Set(parsed.headers).size === parsed.headers.length, basename + ' has duplicate columns')
    const missing = TABLES[table].filter(column => !parsed.headers.includes(column))
    requireThat(!missing.length, basename + ' is missing columns: ' + missing.join(', '))
    // A malformed row's organization cannot be verified. Keep the hash and
    // parsed in-scope rows, but do not keep that CSV's original bytes.
    const artifact: Artifact = { name: entry.name, sha256: sha256(entry.bytes), size: entry.bytes.length }
    if (!parsed.malformed.length) artifact.original = { status: 'available', base64: bytesToBase64(entry.bytes) }
    source.artifacts.push(artifact)
    tables.set(table, parsed.rows.map(row => ({ ...row, artifact })))
    for (const row of parsed.malformed) {
      const reason = 'Row ' + row.reason
      report.quarantined.push({ file: entry.name, line: row.line, reason })
      source.diagnostics.push({ severity: 'warning', code: 'QUARANTINED', message: reason, location: { artifact: entry.name, row: row.line } })
    }
    if (parsed.malformed.length) report.notes.push(basename + ' has malformed rows. Lodge will not retain the original file.')
  }

  for (const table of Object.keys(REQUIRED) as (keyof typeof REQUIRED)[]) {
    requireThat(tables.has(table), 'The Greenhouse package is missing ' + table + '.csv')
  }
  const rows = (table: TableName) => tables.get(table) ?? []
  requireThat(rows('organizations').length === 1 && isId(rows('organizations')[0].values.id), 'organizations.csv must identify exactly one Greenhouse organization')
  const organization = rows('organizations')[0].values.id
  for (const [table, entries] of tables) {
    if (table === 'organizations') continue
    for (const row of entries) {
      requireThat(row.values.organization_id === organization, basenameAt(row) + ' has a missing or different organization_id. Use a snapshot from one Greenhouse organization.')
    }
  }

  const effects = new Map<string, { effects: TargetEffect[]; rejection?: string }>()
  const add = (kind: string, row: Row, id: string, payload: Data, result: { effects: TargetEffect[]; rejection?: string }) => {
    const sourceId = organization + ':' + id
    const location = { artifact: row.artifact.name, row: row.line }
    source.records.push({ namespace: NAMESPACE, kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: row.artifact.sha256, location })
    effects.set(kind + ':' + sourceId, result)
    report.areas[kind] = (report.areas[kind] ?? 0) + 1
  }
  const reject = (kind: string, row: Row, reason: string) => {
    report.quarantined.push({ file: row.artifact.name, line: row.line, reason })
    add(kind, row, 'set-aside:' + row.artifact.name + ':' + row.line, row.values, { effects: [], rejection: reason })
  }
  const warn = (row: Row, message: string) => {
    report.notes.push(basenameAt(row) + ': ' + message)
    source.diagnostics.push({ severity: 'warning', code: 'GREENHOUSE_ROW', message, location: { artifact: row.artifact.name, row: row.line } })
  }
  const timestamp = (row: Row, column: string) => {
    const value = utc(row.values[column])
    if (row.values[column] && !value) warn(row, 'Invalid ' + column + '; the date was left blank.')
    return value
  }
  const targetId = (kind: string, id: string) => NAMESPACE + ':' + organization + ':' + kind + ':' + id
  const mapped = (kind: string, native: string, row: Row, value: Data) => {
    const sourceId = row.values.id, id = targetId(kind, sourceId)
    const imported = { source: NAMESPACE, organization, sourceId, file: row.artifact.name, row: row.line, mappingVersion: MAPPING_VERSION }
    add(kind, row, sourceId, row.values, { effects: [{ targetKind: native, targetId: id, value: { ...value, id, imported } }] })
  }

  // Exact duplicates are set aside. A conflicting identity and all references
  // to it are set aside rather than attaching history to an arbitrary row.
  const keyed = (table: TableName, kind: string, key: (v: CsvRow['values']) => string) => {
    const byId = new Map<string, Row>(), conflicts = new Set<string>()
    for (const row of rows(table)) {
      const id = key(row.values)
      if (!id) { reject(kind, row, 'Missing or invalid Greenhouse identifier.'); continue }
      if (conflicts.has(id)) { reject(kind, row, 'Conflicting rows for the same Greenhouse identifier.'); continue }
      const earlier = byId.get(id)
      if (!earlier) { byId.set(id, row); continue }
      if (canonicalJson(earlier.values) === canonicalJson(row.values)) { reject(kind, row, 'Duplicate row; kept the first copy.'); continue }
      reject(kind, earlier, 'Conflicting rows for the same Greenhouse identifier.')
      reject(kind, row, 'Conflicting rows for the same Greenhouse identifier.')
      byId.delete(id)
      conflicts.add(id)
    }
    return byId
  }

  const idKey = (v: CsvRow['values']) => isId(v.id) ? v.id : ''
  const jobs = keyed('jobs', 'job', idKey)
  const people = keyed('candidates', 'candidate', idKey)
  const applications = keyed('applications', 'application', idKey)
  const affiliations = keyed('applications_jobs', 'job-link', v => isId(v.application_id) && isId(v.job_id) ? v.application_id : '')
  const sources = keyed('sources', 'source', idKey)
  const reasons = keyed('rejection_reasons', 'rejection-reason', idKey)
  const stageRows = keyed('jobs_stages', 'stage', v => isId(v.job_id) && isId(v.stage_id) ? v.job_id + ':' + v.stage_id : '')
  const stages = new Map<string, Map<string, { id: string; name: string; order: number }>>()
  for (const row of stageRows.values()) {
    const v = row.values
    if (!jobs.has(v.job_id)) { reject('stage', row, 'Stage refers to a job outside the accepted jobs.'); continue }
    if (!v.name) { reject('stage', row, 'Stage has no name.'); continue }
    const job = stages.get(v.job_id) ?? new Map()
    job.set(v.stage_id, { id: 'gh-' + v.stage_id, name: v.name, order: Number(v.order) || 0 })
    stages.set(v.job_id, job)
  }

  const contacts = (table: 'candidate_email_addresses' | 'candidate_phone_numbers') => {
    const values = new Map<string, Set<string>>()
    for (const row of rows(table)) {
      const v = row.values
      if (!people.has(v.candidate_id)) { reject(table, row, 'Contact refers to a candidate outside the accepted candidates.'); continue }
      if (!v.value.trim()) continue
      if (table === 'candidate_email_addresses' && !EMAIL.test(v.value.trim())) { reject(table, row, 'Invalid email address.'); continue }
      const list = values.get(v.candidate_id) ?? new Set<string>()
      list.add(v.value.trim())
      values.set(v.candidate_id, list)
    }
    return values
  }
  const emails = contacts('candidate_email_addresses'), phones = contacts('candidate_phone_numbers')

  // Resolve links before emitting vacancies, so even stages missing from the
  // optional stage table can be represented without inventing source order.
  const linked: { row: Row; job: string; stage: string; stageName: string }[] = []
  for (const row of applications.values()) {
    const v = row.values, job = affiliations.get(v.id)?.values.job_id
    if (v.prospect === 'true') { reject('application', row, 'Prospect record; candidate profile only.'); continue }
    if (v.prospect !== 'false') { reject('application', row, 'Application has no valid prospect flag.'); continue }
    if (!people.has(v.candidate_id)) { reject('application', row, 'Application refers to a candidate outside the accepted candidates.'); continue }
    if (!job || !jobs.has(job)) { reject('application', row, 'Application has no link to an accepted job in applications_jobs.csv.'); continue }
    const jobStages = stages.get(job) ?? new Map()
    const stageName = v.stage_name || jobStages.get(v.stage_id)?.name || ''
    const stageKey = isId(v.stage_id) ? v.stage_id : 'name:' + stageName
    const stage = isId(v.stage_id) ? 'gh-' + v.stage_id : 'gh-' + sha256(stageName).slice(0, 16)
    if (stageName && !jobStages.has(stageKey)) jobStages.set(stageKey, { id: stage, name: stageName, order: Number.MAX_SAFE_INTEGER })
    stages.set(job, jobStages)
    linked.push({ row, job, stage: stageName ? stage : '', stageName })
  }
  for (const [id, row] of affiliations) {
    if (!applications.has(id)) reject('job-link', row, 'Job link refers to an application outside the accepted applications.')
  }

  for (const [id, row] of jobs) {
    const v = row.values
    const ordered = [...(stages.get(id)?.values() ?? [])].sort((a, b) => a.order - b.order).map(({ id, name }) => ({ id, name }))
    mapped('job', 'vacancy', row, {
      title: v.name || '(untitled job)', department: '', location: '', description: '',
      manager: '', compensation: null, headcount: null, status: 'imported', hires: 0,
      confidential: v.confidential !== 'false', sourceState: v.status ?? '', sourceRequisition: v.requisition_id ?? '',
      createdAt: timestamp(row, 'created_at'), sourceOpenedAt: timestamp(row, 'opened_at'), sourceClosedAt: timestamp(row, 'closed_at'),
      stages: ordered, rubrics: [], plan: [],
    })
  }
  for (const [id, row] of people) {
    const v = row.values
    const created = timestamp(row, 'created_at'), updated = timestamp(row, 'updated_at')
    const knownDate = updated || created
    if (!knownDate) warn(row, 'No source date for the retention deadline; set one in Lodge.')
    mapped('candidate', 'candidate', row, {
      name: [v.first_name, v.last_name].map(s => s.trim()).filter(Boolean).join(' ') || v.preferred_name || '(no name)',
      preferredName: v.preferred_name ?? '', email: [...emails.get(id) ?? []][0]?.toLowerCase() ?? '', phone: [...phones.get(id) ?? []][0] ?? '',
      location: '', headline: [v.title, v.company].filter(Boolean).join(' · '), skills: '', private: v.private !== 'false',
      source: 'Greenhouse import', createdAt: created, sourceUpdatedAt: updated,
      consent: { basis: 'imported', talentPool: false, at: created, recordedBy: 'import' },
      retainUntil: knownDate ? new Date(Date.parse(knownDate) + retentionDays * 86_400_000).toISOString().slice(0, 10) : '',
    })
  }
  for (const { row, job, stage, stageName } of linked) {
    const v = row.values, outcome = OUTCOMES.get(v.status.trim().toLowerCase())
    if (!outcome) warn(row, 'Unrecognized application status; kept as history.')
    mapped('application', 'application', row, {
      candidate: targetId('candidate', v.candidate_id), vacancy: targetId('job', job), stage, sourceStage: stageName,
      status: 'imported', sourceStatus: v.status, outcome: outcome ?? 'unknown',
      submittedAt: timestamp(row, 'applied_at'), disqualifiedAt: timestamp(row, 'rejected_at'),
      disqualificationReason: reasons.get(v.rejection_reason_id)?.values.name ?? v.rejection_reason_id ?? '',
      source: sources.get(v.source_id)?.values.name || 'Greenhouse', sourceAttributionId: v.source_id ?? '',
      coverNote: '', answers: '', rubricVersion: null, reviewers: [], feedbackReleased: false,
    })
  }

  for (const [table, label] of [['candidate_email_addresses', 'Email addresses'], ['candidate_phone_numbers', 'Phone numbers']] as const) {
    if (!tables.has(table)) report.omitted.push({ file: table + '.csv', reason: label + ' were not in this export.' })
  }
  return {
    source, report,
    mapping: { version: MAPPING_VERSION, map: record => effects.get(record.kind + ':' + record.sourceId)! },
  }
}

function basenameAt(row: Row) {
  return row.artifact.name + ' line ' + row.line
}
