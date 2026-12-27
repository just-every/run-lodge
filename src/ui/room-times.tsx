import { times, zoneOffset } from '../lodge/core/time'

type Interval = { start: string; end: string }
type Zones = { draftZone: string; businessZone: string }
type Session = { room: string; durationMinutes: number }
type Proposal = Session & { starts: string[] }
type Declaration = { name: string; availability: Interval[]; busy: Interval[] }

function Range({ start, end, zone }: Interval & { zone: string }) {
  const local = times(zone)
  const sameDayAndOffset = local.dateOf(start) === local.dateOf(end) &&
    zoneOffset(Date.parse(start), zone) === zoneOffset(Date.parse(end), zone)
  return <><time dateTime={start}>{local.stamped(start)}</time> to <time dateTime={end}>{sameDayAndOffset ? local.clock(end) : local.stamped(end)}</time></>
}

export function DraftRoomTime({ room, start, end, durationMinutes, draftZone, businessZone }: Interval & Zones & Session) {
  return <p style={{ overflowWrap: 'anywhere' }}>
    <bdi>{room || 'No declared room'}</bdi> · {durationMinutes} min<br />
    <Range start={start} end={end} zone={draftZone} />
    {room && businessZone !== draftZone && <><br />Business time · <Range start={start} end={end} zone={businessZone} /></>}
  </p>
}

const byStart = (a: Interval, b: Interval) => Date.parse(a.start) - Date.parse(b.start)

// Conflicts cover the whole search. Show the inputs together without attributing a reason to a particular start.
export function RoomConstraints({ proposals, rooms, businessZone, draftZone }: Zones & { proposals: Proposal[]; rooms?: Declaration[] }) {
  const names = [...new Set(proposals.map(p => p.room).filter(Boolean))]
  if (!names.length) return null
  const business = times(businessZone), draft = times(draftZone)
  return <>
    <p><strong>Room times for this draft</strong> · {businessZone} (business time)</p>
    <p>Reasons can come from different combinations. Check the full session against the room hours and busy times. Allow the break between sessions, even across rooms.</p>
    {names.map(name => {
      const room = rooms?.find(r => r.name === name)
      return <div key={name} style={{ overflowWrap: 'anywhere' }}>
        <strong><bdi>{name}</bdi></strong>
        <ul>
          {proposals.map((p, i) => p.room === name && <li key={i}>Session {i + 1} · {p.durationMinutes} min · Proposed starts
            <ul>{p.starts.map(start => <li key={start}>
              <time dateTime={start}>{business.stamped(start)}</time>
              {businessZone !== draftZone && <> (draft · <time dateTime={start}>{draft.stamped(start)}</time>)</>}
            </li>)}</ul>
          </li>)}
          {room ? <>
            {room.availability.toSorted(byStart).map((w, i) => <li key={i}>Declared available · <Range {...w} zone={businessZone} /></li>)}
            {!room.availability.length && <li>No availability declared.</li>}
            {room.busy.toSorted(byStart).map((w, i) => <li key={i}>Busy · <Range {...w} zone={businessZone} /></li>)}
            {!room.busy.length && <li>No busy times declared.</li>}
          </> : <li>Room declaration unavailable for this pool version.</li>}
        </ul>
      </div>
    })}
  </>
}
