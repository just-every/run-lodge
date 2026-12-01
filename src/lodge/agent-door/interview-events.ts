import type { AgentEvent } from '../../modules/agent-door/types.ts'
import { now, uid, type Actor, type Data } from '../core/types.ts'
import { resourceUri } from './resource-uri.ts'

/** Use Base's retained log in the same D1 batch as the native interview write. */
export function interviewEvent(db: D1Database, id: string, before: Data | undefined, after: Data | null, actor: Actor | null) {
  const uri = resourceUri('interview', id)
  if (!after) {
    // Keep cursor positions usable after erasure without retaining the interview or actor.
    return db.prepare("UPDATE agent_door_events SET uri='',event=json_object('id',id,'tombstone',json('true')) WHERE uri=?").bind(uri)
  }
  if (!actor || after.imported) return
  let type: string
  if (after.status === 'cancelled' && before?.status !== 'cancelled') type = 'interview.cancelled'
  else if (after.status === 'scheduled' && before?.status !== 'scheduled') type = 'interview.booked'
  else if (after.status === 'scheduled' && after.start !== before?.start) type = 'interview.rescheduled'
  else return

  // Candidate actions carry an opaque identity and never expose the candidate's display name.
  const event: AgentEvent = {
    id: uid(), type, uri, at: now(),
    actor: { kind: 'person', person: { id: actor.id, name: actor.roles.length || actor.owner ? actor.name : 'Candidate' } },
    ...(after.status === 'scheduled' ? { start: after.start } : {}),
  }
  return db.prepare('INSERT INTO agent_door_events(id,uri,event) VALUES(?,?,?)').bind(event.id, uri, JSON.stringify(event))
}
