import { canSeeCompliance, isCompliance } from '../core/access'
import type { State } from '../core/state'
import { requireThat, type Actor, type Data } from '../core/types'
import type { SelfIdentification } from '../records/self-identification'
import { complianceVacancies } from './workspace'

const DEFINITIONS = {
  applicants: 'Each visible Lodge application counts once for its job and recorded intake path. Repeat receipts, inert imports and applications marked as spam are excluded. Transfers count separately for each job. Older public records without a known path are grouped as unrecorded.',
  responses: 'Answered means at least one answer. Declined means at least one explicit decline and no answers. No response means the reviewed questionnaire was offered and every question was left blank. Not offered means no reviewed questionnaire or invitation was recorded. Legacy monitoring is outside these totals.',
  questions: 'Per-question counts are grouped by job, intake path, language and questionnaire version. An application may answer one question and decline another.',
  dispositions: 'Each application has its current disposition. Rejected and withdrawn applications carry the listed reason from their current close when available. A withdrawal through the candidate account is identified separately.',
}
const counts = () => ({ applicants: 0, answered: 0, declined: 0, noResponse: 0, notOffered: 0 })

function intakePath(app: Data, publicReceipt: boolean): string {
  if (app.intakePath) return app.intakePath
  if (app.internal) return 'Internal application'
  if (app.referral) return 'Employee referral'
  if (app.agencySubmission) return 'Agency submission'
  if (app.event) return 'Hiring event'
  if (app.activated) return 'Carried forward'
  if (app.transferredFrom) return 'Job transfer'
  if (!publicReceipt) return 'Staff entry'
  if (app.source === 'Application page') return 'Careers page'
  if (['Careers page (embedded)', 'Careers page (API)'].includes(app.source)) return app.source
  return 'Public intake (unrecorded path)'
}

function disposition(app: Data, event?: Data) {
  const status: string = app.status
  const close = status === 'rejected' || status === 'withdrawn'
  const selfWithdrawn = status === 'withdrawn' && event?.reason === 'Withdrawn by candidate' && app.candidateWithdrawnAt
  return { status, reason: (event?.closeReason ?? null) as string | null, label: (event?.closeReason ? event.reason : selfWithdrawn ? 'Withdrawn by candidate' : close ? 'No listed reason' : '') as string }
}

type Counts = ReturnType<typeof counts>
type Disposition = ReturnType<typeof disposition>
type QuestionTally = {
  language: string; version: number; question: string; group: string; text: string;
  answered: number; declined: number; noResponse: number; choices: { label: string; count: number }[];
}
type Group = {
  job: string; path: string; counts: Counts;
  dispositions: Map<string, Disposition & { count: number }>; questions: Map<string, QuestionTally>;
}

function responseStatus(record?: SelfIdentification): Exclude<keyof Counts, 'applicants'> {
  if (!record) return 'notOffered'
  if (record.responses.some(r => r.status === 'answered')) return 'answered'
  if (record.responses.some(r => r.status === 'declined')) return 'declined'
  return 'noResponse'
}

export function applicantFlow(s: State, a: Actor, filters: { job?: string; path?: string } = {}, detail = false) {
  requireThat(isCompliance(a), 'A human compliance grant is required', 403)
  const jobs = complianceVacancies(s, a).filter(v => !v.imported).map(v => ({ id: v.id, title: s.get('vacancy', v.id).title as string }))
    .sort((x, y) => x.title.localeCompare(y.title) || x.id.localeCompare(y.id))
  requireThat(!filters.job || jobs.some(j => j.id === filters.job), 'Job not found', 404)
  const allowed = new Set(jobs.filter(j => !filters.job || j.id === filters.job).map(j => j.id))
  const applications = s.all('application').filter(app => allowed.has(app.vacancy) && !app.imported && app.status !== 'spam' && canSeeCompliance(s, a, app))
  const receipts = new Set(s.all('receipt').filter(r => !r.repeat).map(r => r.application))
  const paths = new Set<string>()
  const selected = new Map<string, { app: Data; path: string }>()
  for (const app of applications) {
    const path = intakePath(app, receipts.has(app.id))
    paths.add(path)
    if (!filters.path || filters.path === path) selected.set(app.id, { app, path })
  }
  const records = new Map<string, SelfIdentification>()
  for (const row of s.all('monitoring')) {
    if (row.type === 'self-identification' && selected.has(row.application)) records.set(row.application, s.get('monitoring', row.id) as SelfIdentification)
  }
  const closes = new Map<string, Data>()
  for (const event of s.all('stage-event')) {
    if (!['rejected', 'withdrawn'].includes(event.to)) continue
    const app = selected.get(event.application)?.app
    if (app?.status === event.to && app?.closedAt === event.at) closes.set(event.application, s.get('stage-event', event.id))
  }
  const totals = counts()
  const rows = []
  const groups = new Map<string, Group>()
  for (const { app, path } of selected.values()) {
    const record = records.get(app.id), status = responseStatus(record), current = disposition(app, closes.get(app.id))
    const key = JSON.stringify([app.vacancy, path])
    if (!groups.has(key)) groups.set(key, { job: app.vacancy as string, path, counts: counts(), dispositions: new Map(), questions: new Map() })
    const group = groups.get(key)!
    group.counts.applicants++
    group.counts[status]++
    totals.applicants++
    totals[status]++
    const dispositionKey = JSON.stringify(current)
    const tally = group.dispositions.get(dispositionKey) ?? { ...current, count: 0 }
    tally.count++
    group.dispositions.set(dispositionKey, tally)
    if (record) {
      const { language, version } = record.questionnaire
      for (const q of record.questionnaire.questions) {
        const questionKey = JSON.stringify([language, version, q.id])
        const tally = group.questions.get(questionKey) ?? {
          language, version, question: q.id, group: q.group, text: q.text, answered: 0, declined: 0, noResponse: 0,
          choices: q.options.map(label => ({ label, count: 0 })),
        }
        const response = record.responses.find(r => r.question === q.id)
        tally[response?.status ?? 'noResponse']++
        if (response?.status === 'answered') {
          const choice = tally.choices.find(choice => choice.label === response.answer)
          if (choice) choice.count++
        }
        group.questions.set(questionKey, tally)
      }
    }
    if (detail) rows.push({
      application: app.id, job: app.vacancy, path, submittedAt: app.submittedAt, status, disposition: current,
      ...(record ? {} : { notOfferedReason: 'No reviewed questionnaire or invitation recorded' }),
      selfIdentification: record ? {
        questionnaire: record.questionnaire, noticeVersion: record.noticeVersion, cpraNoticeVersion: record.cpraNoticeVersion,
        consent: record.consent, recordedAt: record.at, responses: record.responses,
      } : null,
    })
  }
  return {
    definitions: DEFINITIONS, jobs, paths: [...paths].sort(), totals,
    groups: [...groups.values()].sort((x, y) => x.job.localeCompare(y.job) || x.path.localeCompare(y.path))
      .map(g => ({
        ...g,
        dispositions: [...g.dispositions.values()].sort((x, y) => x.status.localeCompare(y.status) || x.label.localeCompare(y.label)),
        questions: [...g.questions.values()].sort((x, y) => x.language.localeCompare(y.language) || x.version - y.version || Number(x.question) - Number(y.question)),
      })),
    ...(detail ? { rows: rows.sort((x, y) => x.job.localeCompare(y.job) || x.path.localeCompare(y.path) || x.application.localeCompare(y.application)) } : {}),
  }
}
