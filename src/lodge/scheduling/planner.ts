import type { State } from '../core/state'
import { canSeeApplication, requireApplication } from '../core/access'
import { currentHuman } from '../core/store'
import { canonical, email, instant, integer, list, now, requireThat, sha256, text, uid, type Actor, type Data } from '../core/types'
import { isZone, toWall } from '../core/time'
import { eligible, poolJobs, schedulingAuthority, windows, words } from './pools'
import { applicationCandidate, candidateApplications } from '../candidate/access'

const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
const interval = (x: Data) => ({ start: Date.parse(x.start), end: Date.parse(x.end) })
const overlaps = (a: Data, b: Data, gap = 0) => a.start < b.end + gap * 60000 && b.start < a.end + gap * 60000
const covered = (ranges: Data[], at: Data) => {
  let through = at.start
  for (const w of ranges.map(interval).sort((x, y) => x.start - y.start)) {
    if (w.start > through) return false
    if (w.end > through) through = w.end
    if (through >= at.end) return true
  }
  return false
}
const localDay = (at: number, zone: string) => new Date(toWall(at, zone)).toISOString().slice(0, 10)
const sameDay = (x: Data, y: Data, zone: string) => localDay(x.start, zone) === localDay(y.start, zone)

/** Revisions fence both changed assignments and newly inserted native bookings. No provider is contacted. */
async function basis(s: State, app: Data, pool: Data, draft: Data) {
  const { id, request, fingerprintVersion } = draft
  const refs: unknown[] = [['application', app.id, s.revisionOf('application', app.id)], ['candidate', app.candidate, s.revisionOf('candidate', app.candidate)], ['vacancy', app.vacancy, s.revisionOf('vacancy', app.vacancy)], ['interviewer-pool', pool.id, s.revisionOf('interviewer-pool', pool.id)]]
  const kinds = ['member', 'interview', 'permission-level', 'department', 'office', 'business']
  if (request.replacement) kinds.push('application', 'candidate')
  for (const kind of kinds)
    refs.push([kind, s.scan(kind).map(r => [r.id, s.revisionOf(kind, r.id)]).sort((x, y) => String(x[0]).localeCompare(String(y[0])))])
  return sha256(canonical(fingerprintVersion === 2 ? { id, request, refs } : refs))
}

function choices<T>(items: T[], count: number): T[][] {
  if (!count) return [[]]
  return items.flatMap((item, i) => choices(items.slice(i + 1), count - 1).map(rest => [item, ...rest]))
}

function solve(s: State, app: Data, config: Data, request: Data) {
  const failures = new Set<string>(), alternatives: Data[][] = []
  const fail = (message: string) => { if (failures.size < 80) failures.add(message); return false }
  const members = new Map<string, Data>(config.members.map((m: Data) => [m.email, m]))
  const target = request.replacement?.interview
  const booked: Data[] = s.scan('interview').filter(i => i.id !== target && i.status === 'scheduled' && i.start).map(i => ({ ...i, start: Date.parse(i.start), end: Date.parse(i.start) + i.durationMinutes * 60000 }))
  const ownApps = target ? candidateApplications(s, app) : new Set([app.id])
  if (target) s.scan('department')
  const allowed = target ? new Set(config.members.flatMap((m: Data) => {
    // Joining the panel must allow the panellist to reach the kit under current privacy rules.
    const actor = currentHuman(s, m.email)
    return actor && canSeeApplication(s, actor, app, [m.email]) ? [m.email] : []
  })) : null
  let attempts = 0, limited = false
  const fitsMember = (who: string, at: Data, selected: Data[], title: string) => {
    const m = members.get(who)
    if (!m || !eligible(s.find('member', who))) return fail(title + ': a declared participant is no longer eligible')
    if (allowed && !allowed.has(who)) return fail(title + ': ' + who + ' cannot access this application’s interview kit')
    if (!covered(m.availability, at)) return fail(title + ': ' + who + ' has no recorded availability for this time')
    const start = new Date(toWall(at.start, m.timezone)), end = new Date(toWall(at.end, m.timezone))
    if (start.toISOString().slice(0, 10) !== end.toISOString().slice(0, 10) || !m.weekdays.includes(start.getUTCDay()) || start.getUTCHours() * 60 + start.getUTCMinutes() < minutes(m.workStart) || end.getUTCHours() * 60 + end.getUTCMinutes() > minutes(m.workEnd))
      return fail(title + ': ' + who + ' is outside declared working hours')
    const work = [...booked.filter(i => i.participants.includes(who)), ...selected.filter(i => i.participants.includes(who))]
    if (work.some(i => overlaps(i, at, m.breakMinutes))) return fail(title + ': ' + who + ' has a native booking conflict or insufficient break')
    if (work.filter(i => sameDay(i, at, m.timezone)).length >= m.dailyCap) return fail(title + ': ' + who + ' exceeds the declared daily cap')
    return true
  }
  const fitsTime = (session: Data, at: Data, selected: Data[]) => {
    const title = session.title
    if (target && at.start <= Date.now()) return fail(title + ': proposed start has passed')
    if (selected.length && !sameDay(at, selected[0], request.candidateTimezone)) return fail(title + ': sessions must be on the same candidate-local day')
    if (!covered(request.candidateAvailability, at)) return fail(title + ': candidate has no recorded availability')
    if (selected.some(i => overlaps(i, at, request.candidateBreakMinutes)) || booked.some(i => ownApps.has(i.application) && overlaps(i, at, request.candidateBreakMinutes))) return fail(title + ': candidate sessions overlap or have insufficient break')
    const room = config.rooms.find((r: Data) => r.name === session.room)
    if (session.room && (!room || !covered(room.availability, at) || room.busy.some((r: Data) => overlaps(interval(r), at)) || selected.some(i => i.room === session.room && overlaps(i, at)) || booked.some(i => (i.room || i.location) === session.room && overlaps(i, at)))) return fail(title + ': declared room is unavailable or occupied')
    return true
  }
  const sessionAt = (session: Data, start: string, participants: string[]) => {
    const at = { start: Date.parse(start), end: Date.parse(start) + session.durationMinutes * 60000 }
    return { ...at, planItem: session.planItem, title: session.title, startISO: start, endISO: new Date(at.end).toISOString(), participants, required: session.required, optional: session.optional, qualifications: session.qualifications, omitted: [], room: session.room }
  }
  const search = (selected: Data[]) => {
    if (alternatives.length >= 5 || limited) return
    if (selected.length === request.sessions.length) {
      // Required attendance across the entire day takes precedence over optional attendance.
      const day: Data[] = selected.map(item => ({ ...item, participants: [...item.participants], omitted: [] as string[] }))
      for (const [i, item] of day.entries()) for (const who of item.optional) {
        const member = members.get(who)
        if (!request.excluded.includes(who) && member && item.qualifications.every((q: string) => member.qualifications.includes(q)) && fitsMember(who, item, day.filter((_, j) => i !== j), item.title)) item.participants.push(who)
        else item.omitted.push(who)
      }
      alternatives.push(day)
      return
    }
    const session = request.sessions[selected.length], title = session.title
    if (session.required.some((p: string) => request.excluded.includes(p))) { fail(title + ': required participant was excluded; revise the required panel'); return }
    const qualified = config.members.filter((m: Data) => eligible(s.find('member', m.email)) && session.qualifications.every((q: string) => m.qualifications.includes(q))).map((m: Data) => m.email)
    if (!session.required.every((p: string) => qualified.includes(p))) { fail(title + ': required participant lacks a current declared qualification'); return }
    const fill = qualified.filter((p: string) => !session.required.includes(p) && !session.optional.includes(p) && !request.excluded.includes(p))
    const panels = choices(fill, session.size - session.required.length).map(rest => [...session.required, ...rest])
    if (!panels.length) { fail(title + ': too few qualified pool members'); return }
    if (target) {
      // Each replacement alternative is one exact panel and all feasible starts for that panel.
      for (const panel of panels) {
        const options = session.starts.map((start: string) => sessionAt(session, start, panel))
          .filter((at: Data) => fitsTime(session, at, []) && panel.every(who => fitsMember(who, at, [], title)))
        if (options.length) alternatives.push([{ ...options[0], starts: options.map((at: Data) => at.startISO) }])
        if (alternatives.length >= 5) break
      }
      return
    }
    for (const start of session.starts) {
      const at = sessionAt(session, start, [])
      if (!fitsTime(session, at, selected)) continue
      for (const panel of panels) {
        if (++attempts > 20000) { limited = true; return }
        if (panel.some(who => request.excluded.includes(who) || !fitsMember(who, at, selected, title))) continue
        search([...selected, { ...at, participants: panel }])
        if (alternatives.length >= 5 || limited) return
      }
    }
  }
  search([])
  return { alternatives, conflicts: [...failures], searchLimited: limited }
}

function replacementTarget(s: State, app: Data, id: unknown, outgoing: string | null) {
  const iv = s.find('interview', id)
  requireThat(iv && iv.application === app.id, 'Interview not found', 404)
  const pending = iv.status === 'proposed' && iv.rebooking?.pending
  requireThat(!iv.imported && (pending || (iv.status === 'scheduled' && Date.parse(iv.start) > Date.now())), 'Choose an upcoming interview or one awaiting candidate rebooking', 409)
  requireThat(outgoing ? iv.participants.includes(outgoing) : pending, 'Choose a current panellist to replace', 409)
  requireThat(!s.find('interview-transcript', iv.id), 'Recording decisions belong to this panel. Schedule a new interview for a different panel.', 409)
  requireThat(applicationCandidate(s, app)?.email, 'The candidate needs an email address to rebook', 409)
  return iv
}

// Removing a room declaration cannot turn a previously managed room into an unrestricted location.
function declaredRoom(pool: Data, location: string): string {
  return pool.versions.some((version: Data) => version.rooms.some((room: Data) => room.name === location)) ? location : ''
}

export async function planDay(s: State, a: Actor, b: Data) {
  const app = requireApplication(s, a, b.application), vacancy = s.get('vacancy', app.vacancy)
  schedulingAuthority(s, a, vacancy)
  requireThat(app.status === 'active' && !app.imported, 'Choose an active native application', 409)
  const pool = s.get('interviewer-pool', vacancy.id), config = pool.versions.at(-1)
  requireThat(b.poolVersion === pool.version, 'Pool configuration changed; reload the planner', 409)
  requireThat(isZone(b.candidateTimezone), 'Choose a valid candidate time zone')
  const outgoing = b.replacement && b.replacement.outgoing !== null ? email(b.replacement.outgoing, 'Outgoing panellist') : null
  const iv = b.replacement ? replacementTarget(s, app, b.replacement.interview, outgoing) : null
  const excluded = iv ? (outgoing ? [outgoing] : []) : list(b.excluded ?? [], 'Excluded panellists', 8, x => email(x))
  const sessions = list(b.sessions, 'Draft sessions', iv ? 1 : 3, (x: any) => {
    const item = vacancy.plan.find((p: Data) => p.id === x?.planItem)
    requireThat(item && (!iv || item.id === iv.planItem), 'Choose a current interview-plan session')
    const required: string[] = iv ? iv.participants.filter((who: string) => who !== outgoing) : [...new Set(list(x.required, 'Required participants', 4, p => email(p)))]
    const optional: string[] = iv ? [] : [...new Set(list(x.optional ?? [], 'Optional participants', 4, p => email(p)))]
    requireThat([...required, ...optional].every(p => config.members.some((m: Data) => m.email === p)) && !required.some(p => optional.includes(p)), 'Required and optional participants must be distinct declared pool members')
    const size = iv ? iv.participants.length : integer(x.size, 'Required panel size', 1, 4)
    requireThat(required.length <= size, 'Required participants exceed the panel size')
    const starts = [...new Set(list(x.starts, 'Explicit proposed starts', 4, t => instant(t, 'Session start')))].sort()
    requireThat(starts.length > 0, 'Record at least one proposed start')
    const room = iv ? iv.room || declaredRoom(pool, iv.location) : x.room ? text(x.room, 'Room', 80) : ''
    requireThat(iv || !room || config.rooms.some((r: Data) => r.name === room), 'Choose a declared room')
    return { planItem: item.id, title: item.name, durationMinutes: iv?.durationMinutes ?? item.durationMinutes, qualifications: words(x.qualifications, 'Required qualifications'), required, optional, size, starts, room }
  })
  requireThat(sessions.length > 0, 'Choose at least one draft session')
  const request = { sessions, excluded, candidateTimezone: b.candidateTimezone, candidateAvailability: windows(b.candidateAvailability, 'Recorded candidate availability'), candidateBreakMinutes: integer(b.candidateBreakMinutes ?? 0, 'Candidate break', 0, 180), ...(iv ? { replacement: { interview: iv.id, outgoing, previousStart: iv.rebooking?.pending ? iv.rebooking.previousStart : iv.start, location: iv.location } } : {}) }
  const draft = { id: uid(), request, ...(iv && { fingerprintVersion: 2 }) }
  const result = solve(s, app, config, request), fingerprint = await basis(s, app, pool, draft)
  const record = s.put('interview-day', draft.id, { ...draft, application: app.id, vacancy: vacancy.id, poolVersion: pool.version, ...result, fingerprint, status: 'draft', createdBy: a.email, createdAt: now(), providerAvailability: 'unverified', resourceAvailability: 'manually-declared-unverified' })
  s.audit(a, 'interview-day-drafted', 'interview-day:' + record.id, { application: app.id })
  return record
}

export async function reviewDay(s: State, a: Actor, b: Data) {
  const draft = s.get('interview-day', b.id), app = requireApplication(s, a, draft.application)
  schedulingAuthority(s, a, s.get('vacancy', app.vacancy))
  const pool = s.get('interviewer-pool', app.vacancy)
  requireThat(app.status === 'active' && draft.status === 'draft', 'This draft is closed or already reviewed', 409)
  requireThat(b.fingerprint === draft.fingerprint && draft.fingerprint === await basis(s, app, pool, draft), 'Draft is stale: members, assignments or configuration changed; plan again', 409)
  const alternative = integer(b.alternative, 'Alternative panel', 0, draft.alternatives.length - 1)
  const record = s.put('interview-day', draft.id, { ...draft, status: 'reviewed', review: { by: a.email, at: now(), alternative, fingerprint: draft.fingerprint } })
  s.audit(a, 'interview-day-reviewed', 'interview-day:' + draft.id, { application: app.id, alternative })
  return record
}

/** Recheck the exact approved panel and times using current local records. */
export function rebookingStarts(s: State, app: Data, iv: Data) {
  const vacancy = s.get('vacancy', app.vacancy), pool = s.find('interviewer-pool', vacancy.id)
  if (!pool || vacancy.status === 'closed' || !applicationCandidate(s, app)) return []
  const request = iv.rebooking.request, [session] = request.sessions
  const room = session.room || iv.room || declaredRoom(pool, iv.location)
  return solve(s, app, pool.versions.at(-1), { ...request, sessions: [{ ...session, room }] }).alternatives[0]?.[0].starts ?? []
}

export async function applySubstitute(s: State, a: Actor, b: Data) {
  const draft = s.get('interview-day', b.id), app = requireApplication(s, a, draft.application)
  const vacancy = s.get('vacancy', app.vacancy)
  schedulingAuthority(s, a, vacancy)
  const replacement = draft.request.replacement
  requireThat(app.status === 'active' && vacancy.status !== 'closed' && replacement && draft.status === 'reviewed', 'Review a replacement for an active interview first', 409)
  const pool = s.get('interviewer-pool', app.vacancy)
  requireThat(b.fingerprint === draft.review.fingerprint && draft.fingerprint === await basis(s, app, pool, draft), 'Approval is stale: plan and review the replacement again', 409)
  const iv = replacementTarget(s, app, replacement.interview, replacement.outgoing)
  const [choice] = draft.alternatives[draft.review.alternative]
  const { participants, starts } = choice
  const session = { ...draft.request.sessions[0], starts, required: participants }
  const at = now()
  const updated = {
    ...iv, participants, slots: starts, status: 'proposed', start: null, scheduledBy: null, scheduledAt: null,
    availability: Object.fromEntries(participants.map((who: string) => [who, starts.map((_: string, i: number) => i)])),
    candidateToken: null, candidateRespondedAt: null,
    selfScheduling: { enabled: true, by: a.id, at },
    rebooking: { id: draft.id, previousStart: replacement.previousStart, pending: true, request: { ...draft.request, sessions: [session] } },
    observations: [...(iv.observations ?? []), replacement.outgoing
      ? { kind: 'replacement-applied', at, previousScheduledAt: iv.scheduledAt }
      : { kind: 'rebooking-times-updated', at }],
  }
  requireThat(rebookingStarts(s, app, updated).length === starts.length, 'Approved times changed; plan and review the replacement again', 409)
  s.put('interview', iv.id, updated)
  const record = s.put('interview-day', draft.id, { ...draft, status: 'applied', applied: { by: a.email, at } })
  s.audit(a, replacement.outgoing ? 'interview-substitute-applied' : 'interview-rebooking-times-updated', 'interview:' + iv.id, { draft: draft.id, outgoing: replacement.outgoing })
  return record
}

export async function schedulingView(s: State, a: Actor, appIds: Set<string>) {
  const jobs = poolJobs(s, a), ids = new Set(jobs.map(v => v.id))
  const pools = s.all('interviewer-pool').filter(p => ids.has(p.vacancy))
  const drafts = []
  for (const draft of s.all('interview-day').filter(d => ids.has(d.vacancy) && appIds.has(d.application))) {
    const app = s.get('application', draft.application), pool = s.find('interviewer-pool', draft.vacancy)
    drafts.push({ ...draft, stale: draft.status !== 'applied' && (!pool || draft.fingerprint !== await basis(s, app, pool, draft)) })
  }
  return { jobs: jobs.map(v => v.id), pools, drafts }
}
