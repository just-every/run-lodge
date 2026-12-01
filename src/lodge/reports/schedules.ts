import branding from '../../branding.json'
import type { Bindings } from '../../auth.server'
import { runtimeBindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import type { MailMessage } from '../../modules/operator-auth/index.mjs'
import { can, isAdmin, managesVacancy } from '../core/access'
import { businessZone } from '../core/time'
import type { State } from '../core/state'
import { load, save } from '../core/store'
import { canonical, Fault, now, requireThat, sha256, type Actor, type Data } from '../core/types'
import { memberActor } from '../notify/describe'
import { activeApplicationTransport, currentTransport } from '../communications/transport'
import { analysisScope, type AnalysisScope } from '../analysis/scope'
import { CADENCE, MONTHLY_CADENCE, followingDate, occurrence, periodFor, type Frequency } from './calendar'
import { calculate, FUNNEL } from './calculate'

export const SUBJECT = `${branding.name}: weekly source and funnel report`
export function reportAdmin(a: Actor) { requireThat(!a.agent && isAdmin(a), 'Only a current human owner or hiring admin can configure recruiting reports', 403) }
type Operator = { id: string; email: string; role: string; status: string; version: number }
async function native(env: Bindings, s: State, email: string, id?: string) {
  const operator = await env.DB.prepare('SELECT id,email,role,status,version FROM oa_operators WHERE lower(email)=?').bind(email).first<Operator>()
  const membership = s.find('member', email), member = memberActor(s, membership)
  requireThat(operator?.status === 'active' && (!id || id === operator.id) && member && !membership?.enterprise, 'A reviewed native recipient or author is no longer eligible', 403)
  const a: Actor = { ...member, id: operator.id, owner: operator.role === 'owner' && member.owner }
  requireThat(!a.agent && (isAdmin(a) || a.roles.includes('manager')), 'Reports require current recruiting access', 403)
  return { a, operator }
}
function jobsAllowed(s: State, a: Actor, jobs: string[]) {
  for (const id of jobs) {
    const job = s.get('vacancy', id)
    requireThat(managesVacancy(a, job) && can(s, a, job, 'export'), 'A selected job is no longer authorized for this person', 403)
  }
}
async function reportAccess(env: Bindings, s: State, row: Data, recipient: string) {
  requireThat(row.origin === runtimeBindings(env).AUTH_ORIGIN, 'The reviewed installation address changed', 409)
  const author = await native(env, s, row.authorEmail, row.author), person = await native(env, s, recipient, row.recipientIds?.[recipient])
  reportAdmin(author.a)
  jobsAllowed(s, author.a, row.jobs); jobsAllowed(s, person.a, row.jobs)
  requireThat(businessZone(s.find('business', 'main')) === row.zone, 'The reviewed business time zone changed', 409)
  return { author, person }
}
async function scoped(env: Bindings, s: State, row: Data, recipient: string) {
  const { author, person } = await reportAccess(env, s, row, recipient)
  const authorScope = await analysisScope(s, author.a, env), scope = await analysisScope(s, person.a, env)
  const visible = new Set(authorScope.applications.map(app => app.id))
  const intersection: AnalysisScope = { ...scope, applications: scope.applications.filter(app => visible.has(app.id)) }
  return { author, person, scope: intersection }
}
async function sender(env: Bindings, s: State, epoch?: string) {
  const transport = activeApplicationTransport(s), reviewer = transport && memberActor(s, s.find('member', transport.by))
  requireThat(transport?.replyTo && transport.footer && reviewer && isAdmin(reviewer) && (!epoch || epoch === transport.epoch), 'The installation sender requires a current human admin review', 409)
  const nativeReviewer = await native(env, s, transport.by)
  reportAdmin(nativeReviewer.a)
  return transport
}
async function reviewedEmailSender(env: Bindings, s: State) {
  const transport = await sender(env, s)
  requireThat(await currentTransport(env, transport), 'Sender authentication could not be confirmed', 409)
  return { from: transport.from, replyTo: transport.replyTo, footer: transport.footer, transportEpoch: transport.epoch }
}
async function signature(env: Bindings, a: Actor, preview: Data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(runtimeBindings(env).SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonical({ actor: a.id, session: a.session, preview })))
  return [...new Uint8Array(signed)].map(n => n.toString(16).padStart(2, '0')).join('')
}
async function prepareReport(env: Bindings, s: State, a: Actor, b: Data, frequency: Frequency) {
  reportAdmin(a)
  const monthly = frequency === 'monthly', channel = monthly ? 'inbox' : 'email'
  requireThat(b.channel === undefined || b.channel === channel, `This schedule supports only ${channel} delivery`, 409)
  requireThat(Array.isArray(b.jobs) && b.jobs.length > 0 && b.jobs.length <= 30 && b.jobs.every((id: unknown) => typeof id === 'string') && new Set(b.jobs).size === b.jobs.length, 'Choose one to thirty distinct jobs')
  requireThat(Array.isArray(b.recipients) && b.recipients.length > 0 && b.recipients.length <= 30 && b.recipients.every((email: unknown) => typeof email === 'string' && email.length <= 320 && email === email.toLowerCase()) && new Set(b.recipients).size === b.recipients.length, 'Choose one to thirty distinct native recipients')
  const zone = businessZone(s.find('business', 'main')), dueAt = occurrence(b.firstDate, b.clock, zone)
  requireThat(Date.parse(dueAt) > Date.parse(now()), 'Choose a future first occurrence')
  requireThat(!monthly || b.firstDate.endsWith('-01'), 'Monthly reports are due on the first day of the month')
  const delivery = monthly ? undefined : await reviewedEmailSender(env, s)
  const recipientIds: Record<string, string> = {}
  jobsAllowed(s, a, b.jobs)
  const preview = { author: a.id, authorEmail: a.email, jobs: [...b.jobs].sort(), recipients: [...b.recipients].sort(), firstDate: b.firstDate, clock: b.clock, zone, dueAt, cadence: monthly ? MONTHLY_CADENCE : CADENCE, funnel: FUNNEL, channel, ...delivery, origin: runtimeBindings(env).AUTH_ORIGIN }
  const samples = []
  for (const recipient of preview.recipients) {
    const current = await scoped(env, s, preview, recipient)
    if (monthly) recipientIds[recipient] = current.person.operator.id
    samples.push({ recipient, report: calculate(current.scope, preview.jobs, periodFor(preview.firstDate, frequency)) })
  }
  const reviewed = monthly ? { ...preview, frequency, recipientIds } : preview
  const id = await sha256(canonical(reviewed)), previous = s.find('weekly-report', id)
  // Cancellation or restore invalidates earlier confirmations. Keep the reviewed
  // revision on activation so retrying the same confirmation stays idempotent.
  const reviewRevision = previous && !previous.enabled ? s.revisionOf('weekly-report', id) : previous?.reviewRevision
  const reviewKey = await signature(env, a, { ...reviewed, reviewRevision })
  return { id, previous, reviewRevision, draft: { preview: reviewed, samples, reviewKey } }
}
export async function reportPreview(env: Bindings, s: State, a: Actor, b: Data, frequency: Frequency) {
  return (await prepareReport(env, s, a, b, frequency)).draft
}
export async function enableReport(env: Bindings, s: State, a: Actor, b: Data, frequency: Frequency) {
  requireThat(b.reviewed === true && b.enabled === true, 'Explicitly review and enable this report schedule')
  const { id, previous, reviewRevision, draft } = await prepareReport(env, s, a, b, frequency)
  requireThat(b.reviewKey === draft.reviewKey, 'The reviewed recipients, schedule or sender changed; preview again', 409)
  if (previous?.enabled) return previous
  const row = s.put('weekly-report', id, { ...draft.preview, nextDate: previous?.nextDate ?? draft.preview.firstDate, enabled: true, status: 'scheduled', createdAt: previous?.createdAt ?? now(), reviewRevision })
  s.audit(a, frequency + '-report-enabled', 'weekly-report:' + id)
  return row
}
// Both cadences use the original record kinds so archives retain claims and restore schedules inactive.
const frequencyOf = (row: Data): Frequency => row.frequency ?? 'weekly'
export function ownedReports(s: State, a: Actor, frequency: Frequency) {
  reportAdmin(a)
  return s.all('weekly-report').filter(row => row.author === a.id && frequencyOf(row) === frequency)
}
export function reportAttempts(s: State, row: Data) { return s.all('weekly-report-attempt').filter(r => r.schedule === row.id) }
export function cancelReport(s: State, a: Actor, id: string, frequency: Frequency) {
  reportAdmin(a)
  const row = s.get('weekly-report', id)
  requireThat(row.author === a.id && frequencyOf(row) === frequency, 'Schedule not found', 404)
  s.put('weekly-report', id, { ...row, enabled: false, status: 'canceled' })
  s.audit(a, frequency + '-report-canceled', 'weekly-report:' + id)
}
export async function openReport(env: Bindings, s: State, a: Actor, id: string, frequency: Frequency) {
  const attempt = s.get('weekly-report-attempt', id), row = s.get('weekly-report', attempt.schedule)
  requireThat(!a.agent && attempt.recipientId === a.id && attempt.recipient === a.email, 'Report not found', 404)
  requireThat(frequencyOf(row) === frequency && (frequency !== 'monthly' || attempt.status === 'available'), 'Report not found', 404)
  const current = await scoped(env, s, row, a.email)
  requireThat(current.person.operator.id === a.id, 'Report not found', 404)
  return calculate(current.scope, row.jobs, periodFor(attempt.date, frequency))
}
export async function reportInbox(env: Bindings, s: State, a: Actor) {
  requireThat(!a.agent && (isAdmin(a) || a.roles.includes('manager')), 'Reports require current recruiting access', 403)
  const bySchedule = new Map<string, Data[]>()
  for (const entry of s.all('weekly-report-attempt')) {
    if (entry.status !== 'available' || entry.recipientId !== a.id || entry.recipient !== a.email) continue
    const entries = bySchedule.get(entry.schedule)
    if (entries) entries.push(entry)
    else bySchedule.set(entry.schedule, [entry])
  }
  const reports = []
  for (const [id, entries] of bySchedule) {
    const row = s.get('weekly-report', id)
    if (frequencyOf(row) !== 'monthly' || row.recipientIds?.[a.email] !== a.id) continue
    try { await reportAccess(env, s, row, a.email) }
    catch (error) {
      if (error instanceof Fault && [403, 404, 409].includes(error.status)) continue
      throw error
    }
    const jobs = row.jobs.map((id: string) => s.get('vacancy', id).title)
    for (const entry of entries) reports.push({ id: entry.id, period: periodFor(entry.date, 'monthly'), jobs })
  }
  return reports.sort((a, b) => b.period.from.localeCompare(a.period.from) || a.id.localeCompare(b.id))
}
function nativeFence(env: Bindings, operator: Operator) {
  return env.DB.prepare("INSERT INTO l_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND email=? AND role=? AND version=? AND status='active') THEN 1 ELSE 0 END").bind(operator.id, operator.email, operator.role, operator.version)
}
function scanScope(s: State) {
  for (const kind of ['business', 'member', 'department', 'vacancy', 'permission-level', 'candidate', 'application', 'stage-event', 'interview', 'offer', 'source']) s.scan(kind)
}
async function publishToInbox(env: Bindings, s: State, row: Data, recipient: string, claim: string) {
  // Publish only a private reference. The report itself always comes from the live scoped view.
  s.scan('department')
  const fences: D1PreparedStatement[] = []
  let outcome: Data
  try {
    const { author, person } = await reportAccess(env, s, row, recipient)
    fences.push(nativeFence(env, author.operator), nativeFence(env, person.operator))
    outcome = { status: 'available', recipientId: person.operator.id }
  } catch (error) {
    if (!(error instanceof Fault && [403, 404, 409].includes(error.status))) throw error
    outcome = { status: 'withheld', reason: 'The author, recipient or job access requires fresh review' }
  }
  s.put('weekly-report-attempt', claim, { schedule: row.id, date: row.nextDate, recipient, ...outcome, finishedAt: now() })
  s.audit(null, 'monthly-report-' + outcome.status, 'weekly-report:' + row.id)
  await save(env.DB, s, null, fences)
}
export async function runScheduledReports(env: Bindings, at: number) {
  const listed = await env.DB.prepare("SELECT id FROM l_records WHERE kind='weekly-report' AND json_extract(value,'$.enabled')=1").all<{ id: string }>()
  for (const { id } of listed.results) {
    const initial = await load(env.DB), listedRow = initial.find('weekly-report', id)
    if (!listedRow?.enabled || Date.parse(occurrence(listedRow.nextDate, listedRow.clock, listedRow.zone)) > at) continue
    const date = listedRow.nextDate
    for (const recipient of listedRow.recipients) {
      try {
        let s = await load(env.DB), row = s.get('weekly-report', id)
        if (!row.enabled || row.nextDate !== date) break
        const claim = await sha256(canonical({ schedule: id, date, recipient }))
        if (s.find('weekly-report-attempt', claim)) continue
        // A permission loss or ambiguous request suspends this recipient, including later periods.
        if (s.scan('weekly-report-attempt').some(r => r.schedule === id && r.recipient === recipient && ['uncertain', 'withheld', 'failed'].includes(r.status))) continue
        if (frequencyOf(row) === 'monthly') {
          await publishToInbox(env, s, row, recipient, claim)
          continue
        }
        let current: Awaited<ReturnType<typeof scoped>>, transport: Data
        try {
          current = await scoped(env, s, row, recipient)
          transport = await sender(env, s, row.transportEpoch)
          requireThat(await currentTransport(env, transport), 'Sender authentication changed', 409)
          s = await load(env.DB); row = s.get('weekly-report', id)
          requireThat(row.enabled && row.nextDate === date, 'Schedule was canceled', 409)
          scanScope(s)
          current = await scoped(env, s, row, recipient)
          transport = await sender(env, s, row.transportEpoch)
          requireThat(!s.find('weekly-report-attempt', claim), 'Occurrence already claimed', 409)
        } catch {
          s = await load(env.DB); row = s.get('weekly-report', id)
          if (!row.enabled || row.nextDate !== date || s.find('weekly-report-attempt', claim)) continue
          s.put('weekly-report-attempt', claim, { schedule: id, date, recipient, status: 'withheld', reason: 'Current author, recipient, job access or sender requires fresh review', finishedAt: now() })
          s.audit(null, 'weekly-report-withheld', 'weekly-report:' + id)
          await save(env.DB, s, null); continue
        }
        s.put('weekly-report-attempt', claim, { schedule: id, date, recipient, recipientId: current.person.operator.id, status: 'uncertain', claimedAt: now(), reason: 'Claimed before the single provider request; no automatic retry' })
        s.audit(null, 'weekly-report-claimed', 'weekly-report:' + id)
        await save(env.DB, s, null, [nativeFence(env, current.author.operator), nativeFence(env, current.person.operator), env.DB.prepare('INSERT INTO l_guard SELECT CASE WHEN (SELECT epoch FROM l_application_email_activation WHERE id=1)=? THEN 1 ELSE 0 END').bind(transport.epoch)])
        let outcome: Data
        try {
          const live = await load(env.DB), liveRow = live.get('weekly-report', id)
          requireThat(liveRow.enabled, 'Schedule canceled', 409)
          const liveCurrent = await scoped(env, live, liveRow, recipient); await sender(env, live, row.transportEpoch)
          const report = calculate(liveCurrent.scope, row.jobs, periodFor(date))
          const mail = operatorMail(env)
          requireThat(mail && env.MAIL_PROVIDER === 'sendgrid' && env.RER_DEMO !== '1', 'Installation sender unavailable', 409)
          const message = { from: transport.from, replyTo: transport.replyTo, to: [recipient], subject: SUBJECT, text: ['Weekly source and funnel report', CADENCE, JSON.stringify(report, null, 2), 'Open current authorized report (sign-in required): ' + row.origin + '/reports/weekly/open/' + claim, transport.footer].join('\n\n'), deliveryId: 'weekly-' + claim }
          const receipt = await mail.send(message as unknown as MailMessage)
          const receiptId = typeof receipt.providerMessageId === 'string' && receipt.providerMessageId.length <= 512 && /^[\x20-\x7e]+$/.test(receipt.providerMessageId) && (!env.MAIL_API_KEY || !receipt.providerMessageId.includes(env.MAIL_API_KEY)) ? receipt.providerMessageId : undefined
          outcome = { status: receipt.status === 'accepted' && receiptId ? 'handed' : ['accepted', 'uncertain'].includes(receipt.status) ? 'uncertain' : 'failed', ...(receiptId ? { providerMessageId: receiptId } : {}), reason: receipt.status === 'accepted' && receiptId ? 'Accepted by the provider; recipient delivery is unconfirmed' : 'Provider acceptance unconfirmed; human reconciliation required, no automatic resend' }
        } catch (error) { outcome = { status: error instanceof Fault ? 'withheld' : 'uncertain', reason: 'Dispatch requires human reconciliation; no automatic resend' } }
        const after = await load(env.DB), attempt = after.get('weekly-report-attempt', claim)
        after.put('weekly-report-attempt', claim, { ...attempt, ...outcome, finishedAt: now() })
        after.audit(null, 'weekly-report-' + outcome.status, 'weekly-report:' + id)
        await save(env.DB, after, null)
      } catch (error) { if (!(error instanceof Fault && error.status === 409)) console.error('Scheduled report held', error instanceof Error ? error.name : 'Error') }
    }
    try {
      const s = await load(env.DB), row = s.get('weekly-report', id)
      const attempts = s.scan('weekly-report-attempt')
      const settled = row.recipients.every((recipient: string) => attempts.some(r => r.schedule === id && r.recipient === recipient && (r.date === date || ['uncertain', 'withheld', 'failed'].includes(r.status))))
      if (row.enabled && row.nextDate === date && settled) { s.put('weekly-report', id, { ...row, nextDate: followingDate(date, frequencyOf(row)) }); await save(env.DB, s, null) }
    } catch (error) { if (!(error instanceof Fault && error.status === 409)) throw error }
  }
}
