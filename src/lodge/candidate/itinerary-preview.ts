import type { Data } from '../core/types'
import { esc } from '../http/html.ts'

/** These labels are reviewed in the application language, together with the session fields. */
export const itineraryCopy: Record<string, Record<string, string>> = {
  en: {
    heading: 'Your interview itinerary', zone: 'Time zone', applyZone: 'Show times', download: 'Download calendar',
    scheduled: 'Scheduled', rescheduled: 'Rescheduled', cancelled: 'Canceled', minutes: 'minutes', back: 'Your application',
    attend: 'Sessions to attend', previous: 'Previous start', revision: 'Itinerary revision',
    boundary: 'Local copy only. This page and file send no confirmations, updates, cancellations or reminders. They do not update your calendar or verify video meetings. Check any earlier entries for changes.',
  },
  es: {
    heading: 'Tu itinerario de entrevistas', zone: 'Zona horaria', applyZone: 'Mostrar horarios', download: 'Descargar calendario',
    scheduled: 'Programada', rescheduled: 'Reprogramada', cancelled: 'Cancelada', minutes: 'minutos', back: 'Tu solicitud',
    attend: 'Sesiones a las que debes asistir', previous: 'Inicio anterior', revision: 'Versión del itinerario',
    boundary: 'Solo copia local. Esta página y este archivo no envían confirmaciones, cambios, cancelaciones ni recordatorios. No actualizan tu calendario ni verifican las videollamadas. Comprueba si hay cambios en las entradas anteriores.',
  },
}
export const itineraryWords = Object.keys(itineraryCopy.en)

type Timing = {
  start: string
  durationMinutes: number
  state: 'scheduled' | 'rescheduled' | 'cancelled'
  previousStart?: string
}

type Itinerary = {
  version: number
  at: string
  language: string
  copy: Record<string, string>
  sessions: (Timing & { id: string, title: string, location: string, panel: { name: string, title: string }[] })[]
}

/** Only a recorded move to this start establishes a previous time. A cancellation keeps that history. */
export function itineraryTiming(iv: Data): Timing {
  const last = iv.candidateBookings?.at(-1)
  const from = Date.parse(last?.from), start = Date.parse(iv.start)
  const previousStart = Number.isFinite(from) && from !== start && Date.parse(last.start) === start
    ? new Date(from).toISOString() : undefined
  const state = iv.status === 'cancelled' ? 'cancelled' : previousStart ? 'rescheduled' : 'scheduled'
  return { start: iv.start, durationMinutes: iv.durationMinutes, state, previousStart }
}

/** Format each endpoint in its own offset, including overnight and daylight-saving transitions. */
export function localSessions(view: Pick<Itinerary, 'sessions' | 'copy' | 'language'>, zone: string) {
  const date = new Intl.DateTimeFormat(view.language, { timeZone: zone, weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })
  const clock = new Intl.DateTimeFormat(view.language, { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  const full = (ms: number) => `${date.format(ms)} · ${clock.format(ms)}`
  return view.sessions.toSorted((a, b) =>
    Number(a.state === 'cancelled') - Number(b.state === 'cancelled') || Date.parse(a.start) - Date.parse(b.start)
  ).map(iv => {
    const start = Date.parse(iv.start), end = start + iv.durationMinutes * 60000
    return {
      ...iv, end: new Date(end).toISOString(), startText: full(start),
      endText: date.format(start) === date.format(end) ? clock.format(end) : full(end),
      previousText: iv.previousStart && view.copy.previous ? full(Date.parse(iv.previousStart)) : undefined,
    }
  })
}

export function itineraryPreview(view: Itinerary, zone: string, path: string) {
  const { copy } = view, sessions = localSessions(view, zone)
  const active = sessions.filter(iv => iv.state !== 'cancelled'), cancelled = sessions.filter(iv => iv.state === 'cancelled')
  const session = (iv: typeof sessions[number]) => {
    const range = `<time datetime="${esc(iv.start)}">${esc(iv.startText)}</time> – <time datetime="${esc(iv.end)}">${esc(iv.endText)}</time>`
    return `<section aria-label="${esc(iv.title)}"><h3>${esc(iv.title)}</h3>
      <p role="status"><strong>${esc(copy[iv.state])}</strong> · ${iv.durationMinutes} ${esc(copy.minutes)}</p>
      <p>${iv.state === 'cancelled' ? `<s>${range}</s>` : `<strong>${range}</strong>`}</p>
      <p>${esc(iv.location)}</p>
      ${iv.previousText ? `<p class="meta">${esc(copy.previous)} · <s><time datetime="${esc(iv.previousStart)}">${esc(iv.previousText)}</time></s></p>` : ''}
      ${iv.panel.length ? `<ul>${iv.panel.map(p => `<li>${esc(p.name)} · ${esc(p.title)}</li>`).join('')}</ul>` : ''}
    </section>`
  }
  return `<h1>${esc(copy.heading)}</h1>
    <form method="get"><label>${esc(copy.zone)}<input name="zone" value="${esc(zone)}" required maxlength="80"></label><button type="submit">${esc(copy.applyZone)}</button></form>
    <p>${esc(zone)}${copy.revision ? `<br><span class="meta">${esc(copy.revision)} ${view.version}</span>` : ''}</p>
    <h2>${esc(copy.attend ?? copy.scheduled)} (${active.length})</h2>${active.map(session).join('')}
    ${cancelled.length ? `<h2>${esc(copy.cancelled)} (${cancelled.length})</h2>${cancelled.map(session).join('')}` : ''}
    <p><a href="${esc(path)}/calendar.ics?zone=${encodeURIComponent(zone)}">${esc(copy.download)}</a></p>
    <p>${esc(copy.boundary)}</p>`
}

const icsText = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[;,]/g, c => '\\' + c)
const icsTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
function fold(line: string) {
  const result: string[] = [], encoder = new TextEncoder()
  let part = '', bytes = 0
  for (const char of line) {
    const n = encoder.encode(char).length
    if (bytes + n > 75) { result.push(part); part = ' '; bytes = 1 }
    part += char; bytes += n
  }
  return [...result, part].join('\r\n')
}

/** A standalone snapshot. The revision and timestamp belong to the review, never the download. */
export function candidateCalendar(view: Itinerary, zone: string) {
  const { copy } = view, stamp = icsTime(view.at)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lodge//Candidate itinerary//EN', 'CALSCALE:GREGORIAN', `X-WR-TIMEZONE:${zone}`]
  for (const iv of localSessions(view, zone)) {
    const cancelled = iv.state === 'cancelled'
    // A calendar's agenda view may show only the event title.
    const summary = cancelled ? `${copy.cancelled} · ${iv.title}` : iv.title
    const description = [
      `${copy[iv.state]} · ${iv.durationMinutes} ${copy.minutes}`, `${iv.startText} – ${iv.endText} (${zone})`,
      ...(iv.previousText ? [`${copy.previous} · ${iv.previousText}`] : []),
      ...iv.panel.map(p => `${p.name} — ${p.title}`),
      ...(copy.revision ? [`${copy.revision} ${view.version}`] : []), copy.boundary,
    ]
    lines.push('BEGIN:VEVENT', `UID:${iv.id}.candidate-itinerary`, `SEQUENCE:${view.version}`, `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(iv.start)}`, `DTEND:${icsTime(iv.end)}`, `STATUS:${cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      `TRANSP:${cancelled ? 'TRANSPARENT' : 'OPAQUE'}`, `SUMMARY:${icsText(summary)}`, `LOCATION:${icsText(iv.location)}`,
      `DESCRIPTION:${icsText(description.join('\n'))}`, 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
