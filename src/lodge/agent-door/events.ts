import type { AgentEvent, EventActor } from '../../modules/agent-door/types.ts'
import { now, uid, type Actor, type Data } from '../core/types.ts'
import { resourceUri } from './resource-uri.ts'

/** Write to Base's retained log in the same D1 batch as the native record. */
export function retainEvent(db: D1Database, type: string, uri: string, actor: EventActor, start?: string) {
  const event: AgentEvent = { id: uid(), type, uri, actor, at: now(), ...(start ? { start } : {}) }
  return db.prepare('INSERT INTO agent_door_events(id,uri,event) VALUES(?,?,?)').bind(event.id, uri, JSON.stringify(event))
}

export function retireRecordEvents(db: D1Database, kind: string, id: string) {
  // Keep cursor positions usable after erasure without retaining the record or actor.
  return db.prepare("UPDATE agent_door_events SET uri='',event=json_object('id',id,'tombstone',json('true')) WHERE uri=?").bind(resourceUri(kind, id))
}

export function interviewEvent(db: D1Database, id: string, before: Data | undefined, after: Data, actor: Actor) {
  if (after.imported) return
  let type: string
  if (after.status === 'cancelled' && before?.status !== 'cancelled') type = 'interview.cancelled'
  else if (after.status === 'scheduled' && before?.status !== 'scheduled') type = 'interview.booked'
  else if (after.status === 'scheduled' && after.start !== before?.start) type = 'interview.rescheduled'
  else return

  // Candidate actions carry an opaque identity and never expose the candidate's display name.
  const who = { id: actor.id, name: actor.roles.length || actor.owner ? actor.name : 'Candidate' }
  const start = after.status === 'scheduled' ? after.start : undefined
  return retainEvent(db, type, resourceUri('interview', id), { kind: 'person', person: who }, start)
}
