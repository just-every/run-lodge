import type { State } from '../core/state'
import { requireApplication, requireManages } from '../core/access'
import { now, requireThat, text, type Actor, type Data } from '../core/types'
import { notifyInterview } from '../notify/emit'
import { bookingConflicts } from '../scheduling/booking-conflicts'
import { eligible } from '../scheduling/pools'

/** Staff explicitly share only the interview title/location and panel-approved proposed times. */
export function selfScheduling(s: State, a: Actor, b: Data) {
  const iv = s.get('interview', b.interview), app = requireApplication(s, a, iv.application)
  requireManages(a, s.get('vacancy', app.vacancy))
  requireThat(app.status === 'active' && iv.status !== 'cancelled', 'This interview is closed', 409)
  const record = s.put('interview', iv.id, { ...iv, selfScheduling: { enabled: b.enabled === true, by: a.id, at: now() } })
  s.audit(a, 'candidate-self-scheduling-changed', 'interview:' + iv.id, { enabled: record.selfScheduling.enabled })
  return record
}

export function ownInterview(s: State, app: Data, id: string) {
  const iv = s.find('interview', id)
  requireThat(iv && iv.application === app.id && iv.selfScheduling, 'This page is not available', 404)
  return iv
}

export function bookableSlots(s: State, app: Data, iv: Data) {
  if (!iv.selfScheduling?.enabled || app.status !== 'active' || !['proposed', 'scheduled'].includes(iv.status)) return []
  if (!iv.participants.every((p: string) => eligible(s.find('member', p)))) return []
  const choices: { index: number; start: string }[] = iv.slots.flatMap((start: string, index: number) =>
    Date.parse(start) > Date.now() && iv.participants.every((p: string) => iv.availability?.[p]?.includes(index)) ? [{ index, start }] : [])
  const conflicts = bookingConflicts(s, app, iv, choices.map(slot => slot.start))
  return choices.filter((_, i) => !conflicts[i].length)
}

export function candidateBook(s: State, a: Actor, app: Data, iv: Data, b: Data) {
  // A stale page cannot overwrite a staff cancellation, change or another candidate booking.
  requireThat((iv.start ?? '') === b.previousStart, 'This interview changed; reload before booking', 409)
  const start = text(b.start, 'Interview time', 40)
  const choices = bookableSlots(s, app, iv)
  requireThat(choices.some((x: Data) => x.start === start), 'This time is no longer available; choose another time', 409)
  const rescheduled = iv.status === 'scheduled'
  const record = s.put('interview', iv.id, { ...iv, status: 'scheduled', start, scheduledBy: a.email, scheduledAt: now(), candidateBookings: [...(iv.candidateBookings ?? []), { from: iv.start ?? null, start, at: now(), by: a.id }] })
  s.audit(a, rescheduled ? 'candidate-interview-rescheduled' : 'candidate-interview-booked', 'interview:' + iv.id, { start })
  notifyInterview(s, record, a.email, 'scheduled')
  return record
}
