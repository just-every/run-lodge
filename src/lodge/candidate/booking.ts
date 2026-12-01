import type { State } from '../core/state'
import { requireApplication, requireManages } from '../core/access'
import { now, requireThat, text, type Actor, type Data } from '../core/types'
import { notifyInterview } from '../notify/emit'
import { eligible } from '../scheduling/pools'
import { rebookingStarts } from '../scheduling/planner'
import { applicationCandidate, candidateApplications } from './access'

/** Staff explicitly share only the interview title/location and panel-approved proposed times. */
export function selfScheduling(s: State, a: Actor, b: Data) {
  const iv = s.get('interview', b.interview), app = requireApplication(s, a, iv.application)
  requireManages(a, s.get('vacancy', app.vacancy))
  requireThat(app.status === 'active' && iv.status !== 'cancelled', 'This interview is closed', 409)
  const record = s.put('interview', iv.id, { ...iv, selfScheduling: { enabled: b.enabled === true, by: a.id, at: now() } })
  s.audit(a, 'candidate-self-scheduling-changed', 'interview:' + iv.id, { enabled: record.selfScheduling.enabled })
  return record
}

export function ownInterview(s: State, a: Actor, id: string, receiptApp?: Data) {
  const iv = s.find('interview', id)
  const app = iv && s.find('application', iv.application)
  const candidate = app && applicationCandidate(s, app)
  requireThat(iv?.selfScheduling && app && candidate?.email?.toLowerCase() === a.email.toLowerCase() &&
    (receiptApp ? iv.application === receiptApp.id : iv.rebooking), 'This page is not available', 404)
  return { app, iv }
}

/** Conflicts fence the complete interview set, including concurrent bookings on another application. */
export function bookableSlots(s: State, app: Data, iv: Data): { index: number; start: string }[] {
  if (!iv.selfScheduling?.enabled || app.status !== 'active' || !['proposed', 'scheduled'].includes(iv.status)) return []
  if (iv.participants.some((p: string) => !eligible(s.find('member', p)))) return []
  if (iv.rebooking) {
    const checked = new Set(rebookingStarts(s, app, iv))
    return iv.slots.flatMap((start: string, index: number) => checked.has(start) && iv.participants.every((p: string) => iv.availability?.[p]?.includes(index)) ? [{ index, start }] : [])
  }
  const ownApps = candidateApplications(s, app)
  const others = s.scan('interview').filter(other => other.id !== iv.id && other.status === 'scheduled' && (ownApps.has(other.application) || other.participants.some((p: string) => iv.participants.includes(p))))
  return iv.slots.flatMap((start: string, index: number) => {
    const from = Date.parse(start), end = from + iv.durationMinutes * 60000
    if (from <= Date.now() || !iv.participants.every((p: string) => iv.availability?.[p]?.includes(index))) return []
    if (others.some(other => from < Date.parse(other.start) + other.durationMinutes * 60000 && end > Date.parse(other.start))) return []
    return [{ index, start }]
  })
}

export function candidateBook(s: State, a: Actor, app: Data, iv: Data, b: Data) {
  // A stale page cannot overwrite a staff cancellation, change or another candidate booking.
  requireThat((iv.start ?? '') === b.previousStart && (!iv.rebooking || s.revisionOf('interview', iv.id) === b.rebooking), 'This interview changed; reload before booking', 409)
  const start = text(b.start, 'Interview time', 40)
  const choices = bookableSlots(s, app, iv)
  requireThat(choices.some((x: Data) => x.start === start), 'This time is no longer available; choose another time', 409)
  const rescheduled = iv.status === 'scheduled' || iv.rebooking?.pending
  const from = iv.start ?? (iv.rebooking?.pending ? iv.rebooking.previousStart : null)
  const record = s.put('interview', iv.id, { ...iv, status: 'scheduled', start, scheduledBy: a.email, scheduledAt: now(), ...(iv.rebooking ? { rebooking: { ...iv.rebooking, pending: false } } : {}), candidateBookings: [...(iv.candidateBookings ?? []), { from, start, at: now(), by: a.id }] })
  s.audit(a, rescheduled ? 'candidate-interview-rescheduled' : 'candidate-interview-booked', 'interview:' + iv.id, { start })
  notifyInterview(s, record, a.email, 'scheduled')
  return record
}
