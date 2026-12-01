import type { State } from '../core/state'
import type { Data } from '../core/types'
import { roomNames } from './pools'

function candidateId(s: State, id: string) {
  let candidate = s.get('candidate', id)
  while (candidate.mergedInto) candidate = s.get('candidate', candidate.mergedInto)
  return candidate.id
}

function declaredRoom(s: State, iv: Data) {
  return iv.room || (iv.location && roomNames(s, iv.vacancy).includes(iv.location) ? iv.location : '')
}

/** Free/busy reasons for the requested interview only. Booking uses a fenced scan by default. */
export function bookingConflicts(s: State, app: Data, iv: Data, starts: string[], interviews?: Data[]): string[][] {
  if (!starts.length) return []
  const candidate = candidateId(s, app.candidate)
  const room = declaredRoom(s, iv)
  const location = room || iv.location
  const bookings = (interviews ?? s.scan('interview')).filter(other => other.id !== iv.id && other.status === 'scheduled')
    .map(other => ({ other, start: Date.parse(other.start), end: Date.parse(other.start) + other.durationMinutes * 60000 }))
  return starts.map(start => {
    const from = Date.parse(start), end = from + iv.durationMinutes * 60000
    const reasons = new Set<string>()
    for (const booking of bookings) {
      if (!(from < booking.end && booking.start < end)) continue
      const other = booking.other
      const otherApp = s.find('application', other.application)
      if (otherApp && candidateId(s, otherApp.candidate) === candidate) reasons.add('The candidate already has a Lodge booking')
      for (const panellist of iv.participants) {
        if (other.participants.includes(panellist)) reasons.add(`Panellist ${panellist} already has a Lodge booking`)
      }
      // Older interviews may have recorded a room only in the location field.
      if (location && location === (other.room || other.location) && (room || declaredRoom(s, other))) {
        reasons.add(`Room ${location} already has a Lodge booking`)
      }
    }
    return [...reasons]
  })
}
