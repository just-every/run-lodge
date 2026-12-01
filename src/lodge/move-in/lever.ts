import { canonicalJson, sha256, type ImportMapping, type SourceArtifact, type SourceRecord, type TargetEffect } from '../../modules/import-kit/src/d1/index'
import { bytesToBase64, requireThat, type Data } from '../core/types'
import { parseCsv, type CsvRow } from './csv'
import type { Built, Report } from './types'
import { readZip } from './zip'

export const NAMESPACE = 'lever'
export const MAPPING_VERSION = 'lever-visual-insights-1'

// The two built-in bulk exports, as documented in Lever's Visual Insights: Exports.
const REQUIRED = {
  opportunities: ['Opportunity ID', 'Contact ID', 'Contact Name', 'Created At (UTC)', 'Posting ID', 'Posting Title', 'Current Stage Name'],
  postings: ['Posting ID', 'Posting Title', 'Date Created (UTC)', 'Status'],
}
const MAPPED = {
  opportunities: new Set([...REQUIRED.opportunities, 'Emails', 'Phones', 'Location', 'Origin', 'Sources',
    'Application Sources', 'Tags', 'Applied At (UTC)', 'Posting Location', 'Posting Department',
    'Posting Team', 'Posting Work Type', 'Is Opportunity Archived', 'Archive Reason', 'Archived At (UTC)',
    'Hired At (UTC)', 'Current Stage ID', 'Stage Entered At (UTC)', 'Stage Name', 'Entered Stage Event At (UTC)']),
  postings: new Set([...REQUIRED.postings, 'Posting Team', 'Posting Commitment', 'Posting Location',
    'Description', 'Additional', 'Visibility', 'Posting Department', 'State']),
}
const FILENAMES = { opportunities: 'Opportunities.csv', postings: 'Job Postings.csv' }
type Table = { artifact: SourceArtifact; rows: CsvRow[]; malformed: { line: number; reason: string }[] }

const ID = /^[a-z0-9][a-z0-9_-]{0,99}$/i
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/
const DAY = 86_400_000
const ref = (kind: string, id: string) => `lever:${kind}:${id}`
const field = (row: CsvRow, key: string) => row.values[key]?.trim() ?? ''

// Visual Insights labels these columns UTC. Unformatted CSVs can omit the zone.
function utc(value: string): string | null {
  if (!value) return ''
  const parts = /^(\d{4}-\d{2}-\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d{1,3})?(?:Z|[ ]?UTC|\+00:00)?)?$/.exec(value)
  if (!parts) return null
  const [, day, hour = '00', minute = '00', second = '00', fraction = ''] = parts
  const date = new Date(`${day}T${hour}:${minute}:${second}${fraction}Z`)
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day ? date.toISOString() : null
}

function group<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const value = key(row)
    const list = groups.get(value)
    if (list) list.push(row)
    else groups.set(value, [row])
  }
  return groups
}

export async function buildLever(filename: string, bytes: Uint8Array, retentionDays: number): Promise<Built> {
  requireThat(bytes.length <= 20_000_000, 'Lever uploads may be at most 20 MB', 413)
  const zipped = /\.zip$/i.test(filename)
  requireThat(zipped || /\.csv$/i.test(filename), 'Choose the Lever Opportunities CSV or a ZIP of the two reports')
  const files = zipped ? await readZip(bytes) : [{ name: filename, bytes }]
  const report: Report & { csvCoverage: NonNullable<Report['csvCoverage']> } = {
    package: { name: filename, files: files.length, bytes: bytes.length },
    areas: {}, quarantined: [], omitted: [
      { file: 'Files and other Lever reports', reason: 'This import carries postings, contacts and opportunity history. Resumes, notes, feedback, interviews, offers and communications need a separate migration.' },
    ],
    orphanedAttachments: [], missingAttachments: [], csvCoverage: [],
    notes: [
      'Lodge imports all Lever history with private access because these reports cannot establish confidentiality or access grants.',
      'Lodge uses the first usable email and phone per contact and prefers Application Sources over Sources. Alternate values, general opportunity details and unmapped columns remain in the original CSVs.',
    ],
  }
  const tables: Partial<Record<keyof typeof REQUIRED, Table>> = {}
  for (const file of files) {
    if (!/\.csv$/i.test(file.name)) {
      report.omitted.push({ file: file.name, reason: 'Only the Opportunities and Job Postings CSV reports are read' })
      continue
    }
    let contents: string
    try { contents = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes) }
    catch { requireThat(false, `${file.name} must be a UTF-8 CSV`) }
    const parsed = parseCsv(contents)
    requireThat(!parsed.error, `${file.name}: ${parsed.error}`)
    const kind = (Object.keys(REQUIRED) as (keyof typeof REQUIRED)[]).find(key => REQUIRED[key].every(header => parsed.headers.includes(header)))
    if (!kind) {
      report.omitted.push({ file: file.name, reason: 'The header does not match a supported Visual Insights report' })
      continue
    }
    requireThat(!tables[kind], `Include one ${FILENAMES[kind]} report from one Lever environment`)
    requireThat(new Set(parsed.headers).size === parsed.headers.length, `${file.name} has repeated CSV headers`)
    const unmapped = parsed.headers.filter(header => !MAPPED[kind].has(header))
      .map(column => ({ column, populated: parsed.rows.filter(row => field(row, column) !== '').length }))
      .filter(column => column.populated > 0)
    report.csvCoverage.push({ file: file.name, rows: parsed.rows.length, unreadable: parsed.malformed.length, originalRetained: true, unmapped })
    tables[kind] = {
      ...parsed,
      artifact: { name: file.name, sha256: sha256(file.bytes), size: file.bytes.length, original: { status: 'available', base64: bytesToBase64(file.bytes) } },
    }
  }
  const { opportunities, postings } = tables
  requireThat(opportunities, 'No Lever Opportunities CSV found. Use the Opportunities bulk export with its original headers.')
  if (!postings) report.omitted.push({ file: FILENAMES.postings, reason: 'Only postings mentioned in the Opportunities report can be imported. Posting descriptions and standalone jobs require the Job Postings report.' })

  const records: SourceRecord[] = []
  const results = new Map<string, ReturnType<ImportMapping['map']>>()
  const add = (kind: string, id: string, table: Table, line: number, value: Data, result: ReturnType<ImportMapping['map']>) => {
    const location = { artifact: table.artifact.name, row: line }
    records.push({ namespace: NAMESPACE, kind, sourceId: id, payload: value, payloadHash: sha256(canonicalJson(value)), artifactHash: table.artifact.sha256, location })
    results.set(`${kind}:${id}`, result)
    report.areas[kind] = (report.areas[kind] ?? 0) + 1
  }
  const effect = (kind: string, sourceId: string, table: Table, line: number, value: Data) => {
    const targetId = ref(kind, sourceId)
    const target: TargetEffect = {
      targetKind: kind, targetId,
      value: { ...value, id: targetId, imported: { source: NAMESPACE, sourceId, file: table.artifact.name, row: line, mappingVersion: MAPPING_VERSION } },
    }
    add(kind, sourceId, table, line, value, { effects: [target] })
  }
  const reject = (table: Table, line: number, reason: string) => {
    report.quarantined.push({ file: table.artifact.name, line, reason })
    add('row', `${table.artifact.sha256}:${line}`, table, line, { reason }, { effects: [], rejection: reason })
  }
  for (const table of postings ? [opportunities, postings] : [opportunities]) {
    for (const row of table.malformed) reject(table, row.line, 'Row ' + row.reason)
  }

  const foundPostings = new Map<string, { line: number; value: Data }>()
  for (const row of postings?.rows ?? []) {
    const id = field(row, 'Posting ID'), title = field(row, 'Posting Title'), createdAt = utc(field(row, 'Date Created (UTC)'))
    if (!ID.test(id) || !title || createdAt === null) {
      reject(postings!, row.line, 'Posting needs a valid Posting ID, Posting Title and UTC creation date if supplied')
      continue
    }
    const value = {
      title, createdAt, sourceState: field(row, 'State') || field(row, 'Status'), sourceStatus: field(row, 'Status'),
      sourceVisibility: field(row, 'Visibility'), department: field(row, 'Posting Department'),
      location: field(row, 'Posting Location'), sourceTeam: field(row, 'Posting Team'),
      sourceCommitment: field(row, 'Posting Commitment'),
      description: [field(row, 'Description'), field(row, 'Additional')].filter(Boolean).join('\n\n'),
    }
    const existing = foundPostings.get(id)
    if (!existing) foundPostings.set(id, { line: row.line, value })
    else if (canonicalJson(existing.value) !== canonicalJson(value)) reject(postings!, row.line, 'Conflicting details for a repeated Posting ID; kept the first valid row')
  }

  const rows = opportunities.rows.flatMap(row => {
    const opportunity = field(row, 'Opportunity ID'), contact = field(row, 'Contact ID'), posting = field(row, 'Posting ID')
    const name = field(row, 'Contact Name'), title = field(row, 'Posting Title')
    const emailField = field(row, 'Emails')
    const email = emailField.split(/[,;]/).map(value => value.trim().toLowerCase()).find(value => EMAIL.test(value)) ?? ''
    const phone = field(row, 'Phones').split(/[,;]/)[0].trim()
    const createdAt = utc(field(row, 'Created At (UTC)')), appliedAt = utc(field(row, 'Applied At (UTC)'))
    const archivedAt = utc(field(row, 'Archived At (UTC)')), hiredAt = utc(field(row, 'Hired At (UTC)'))
    const stage = field(row, 'Current Stage Name'), stageSourceId = field(row, 'Current Stage ID'), eventStage = field(row, 'Stage Name')
    const stageEnteredAt = utc(field(row, 'Stage Entered At (UTC)'))
    const eventAt = utc(field(row, 'Entered Stage Event At (UTC)'))
    const archived = field(row, 'Is Opportunity Archived').toLowerCase(), archiveReason = field(row, 'Archive Reason')
    const why = !ID.test(opportunity) || !ID.test(contact) || !name ? 'Opportunity needs an Opportunity ID, Contact ID and Contact Name'
      : (posting ? !ID.test(posting) || (!title && !foundPostings.has(posting)) : !!title) ? 'Opportunity has an incomplete posting reference'
      : emailField && !email ? 'Opportunity has no readable email address in Emails'
      : !['', 'yes', 'no', 'true', 'false', '1', '0'].includes(archived) ? 'Is Opportunity Archived is not a readable yes/no value'
      : eventAt !== null && !!eventStage !== !!eventAt ? 'Stage event needs both a Stage Name and an Entered Stage Event At (UTC) value'
      : null
    if (why || createdAt === null || appliedAt === null || archivedAt === null || hiredAt === null || stageEnteredAt === null || eventAt === null) {
      reject(opportunities, row.line, why ?? 'Opportunity contains an invalid UTC date')
      return []
    }
    const outcome = hiredAt || /^hired$/i.test(archiveReason) ? 'hired'
      : archivedAt || archiveReason || ['true', 'yes', '1'].includes(archived) ? 'archived'
      : ['false', 'no', '0'].includes(archived) ? 'open-in-source' : 'unknown'
    const source = field(row, 'Application Sources') || field(row, 'Sources')
    return [{ row, opportunity, contact, posting, name, title, email, phone, createdAt, appliedAt, archivedAt, hiredAt, stage, stageSourceId, stageEnteredAt, eventStage, eventAt, archiveReason, outcome, source }]
  })

  const accepted = [...group(rows, row => row.opportunity).values()].flatMap(list => {
    if (new Set(list.map(row => row.contact)).size === 1) return list
    for (const { row } of list) reject(opportunities, row.line, 'One Opportunity ID refers to multiple Contact IDs')
    return []
  })
  const applicationRows = group(accepted.filter(row => row.posting), row => `${row.opportunity}:${row.posting}`)
  for (const [id, list] of applicationRows) {
    const first = list[0]
    const matching = list.filter(row => {
      if (row.stage === first.stage && row.outcome === first.outcome && row.archiveReason === first.archiveReason && row.archivedAt === first.archivedAt && row.hiredAt === first.hiredAt) return true
      reject(opportunities, row.row.line, 'Conflicting current stage or archive details for a repeated opportunity and posting; kept the first valid row')
      return false
    })
    applicationRows.set(id, matching)
  }
  const linked = [...applicationRows.values()].flat()
  if (applicationRows.size) report.notes.push(postings
    ? 'For jobs present in both reports, job fields come from Job Postings. Opportunity rows can repeat contact, posting and stage details.'
    : 'For each inferred job, Lodge uses the first accepted opportunity row for posting details.')
  const byPosting = group(linked, row => row.posting)
  const stageId = (stage: string) => 'lever-' + sha256(stage).slice(0, 16)
  for (const id of new Set([...foundPostings.keys(), ...byPosting.keys()])) {
    const details = foundPostings.get(id), list = byPosting.get(id) ?? []
    const first = list[0]
    const value = details?.value ?? {
      title: first.title, department: field(first.row, 'Posting Department'),
      location: field(first.row, 'Posting Location'), sourceTeam: field(first.row, 'Posting Team'),
      sourceCommitment: field(first.row, 'Posting Work Type'), description: '', createdAt: '', sourceState: '',
    }
    const stages = [...new Set(list.flatMap(row => [row.eventStage, row.stage]).filter(Boolean))]
    effect('vacancy', id, details ? postings! : opportunities, details?.line ?? first.row.line, {
      ...value, status: 'imported', confidential: true, manager: '', compensation: null, headcount: null,
      stages: stages.map(name => ({ name, id: stageId(name) })), rubrics: [], plan: [], hires: 0,
    })
  }

  let missingRetentionDate = 0
  const generalRows = accepted.filter(row => !row.posting)
  for (const [id, list] of group([...linked, ...generalRows].sort((a, b) => a.row.line - b.row.line), row => row.contact)) {
    const first = list[0]
    const firstValue = (key: 'email' | 'phone') => list.find(row => row[key])?.[key] ?? ''
    let createdAt = '', latest = ''
    for (const row of list) {
      if (row.createdAt && (!createdAt || row.createdAt < createdAt)) createdAt = row.createdAt
      for (const date of [row.createdAt, row.appliedAt, row.archivedAt, row.hiredAt, row.stageEnteredAt, row.eventAt]) if (date > latest) latest = date
    }
    if (!latest) missingRetentionDate++
    effect('candidate', id, opportunities, first.row.line, {
      name: first.name, email: firstValue('email'), phone: firstValue('phone'), location: field(first.row, 'Location'),
      headline: '', skills: '', tags: field(first.row, 'Tags'), private: true, createdAt,
      source: first.source ? 'Lever import (' + first.source + ')' : 'Lever import',
      consent: { basis: 'imported', talentPool: false, at: createdAt, recordedBy: 'import' },
      retainUntil: latest ? new Date(Date.parse(latest) + retentionDays * DAY).toISOString().slice(0, 10) : '1970-01-01',
    })
  }
  if (missingRetentionDate) report.notes.push(`Candidates due for retention review because the report gave no source dates: ${missingRetentionDate}.`)

  const general = new Set(generalRows.map(row => row.opportunity)).size
  if (general) report.notes.push(`Contacts from general opportunities are imported without a job application (${general} opportunities).`)
  let repeats = 0
  for (const [id, list] of applicationRows) {
    const first = list[0], { contact, posting, stage, outcome, archiveReason, archivedAt, hiredAt, appliedAt, createdAt, source } = first
    effect('application', id, opportunities, first.row.line, {
      candidate: ref('candidate', contact), vacancy: ref('vacancy', posting), stage: stage ? stageId(stage) : '',
      sourceStage: stage, sourceStageId: first.stageSourceId, sourceStageEnteredAt: first.stageEnteredAt,
      sourceCreatedAt: createdAt, sourceAppliedAt: appliedAt, status: 'imported', outcome, disqualificationReason: archiveReason, disqualifiedAt: archivedAt,
      sourceHiredAt: hiredAt, submittedAt: appliedAt || createdAt, source: source || 'Lever',
      sourceOrigin: field(first.row, 'Origin'), tags: field(first.row, 'Tags'), rubricVersion: null, reviewers: [], feedbackReleased: false,
    })
    const events = new Map<string, typeof first>()
    for (const row of list) {
      if (row.eventStage && row.eventAt) {
        const key = `${row.eventAt}:${row.eventStage}`
        if (events.has(key)) repeats++
        else events.set(key, row)
      } else if (row !== first) repeats++
    }
    let from: string | null = null
    for (const [key, row] of [...events].sort(([a], [b]) => a.localeCompare(b))) {
      const to = stageId(row.eventStage)
      effect('stage-event', `${id}:${sha256(key).slice(0, 24)}`, opportunities, row.row.line, {
        application: ref('application', id), from, to, at: row.eventAt, actor: 'Lever import', reason: 'Stage recorded in Lever',
      })
      from = to
    }
  }
  if (repeats) report.notes.push(`Repeated opportunity rows skipped: ${repeats}.`)
  const mapping: ImportMapping = { version: MAPPING_VERSION, map: record => results.get(`${record.kind}:${record.sourceId}`)! }
  return { mapping, report, source: { records, artifacts: [opportunities.artifact, ...(postings ? [postings.artifact] : [])], diagnostics: [] } }
}
