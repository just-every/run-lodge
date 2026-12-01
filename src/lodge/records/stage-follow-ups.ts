import { requireAdmin } from '../core/access'
import type { State } from '../core/state'
import { email, integer, now, requireThat, text, uid, type Actor, type Data } from '../core/types'
import { jobForm } from './questions'
import { matches, screeningCondition } from './rules'
import { stageFollowUpOwner, stageFollowUpTask } from './tasks'

export function requireStageFollowUpAdmin(a: Actor) {
  requireAdmin(a)
  requireThat(!a.agent, 'A human hiring admin must review stage follow-ups', 403)
}

function objectiveQuestion(s: State, v: Data, id: unknown) {
  return jobForm(s, v).find(q => q.question === id && q.objective)
}

/** Called by sandbox edits only. Each saved condition is tied to the exact question version. */
export function stageFollowUp(s: State, a: Actor, b: Data) {
  requireStageFollowUpAdmin(a)
  const v = s.get('vacancy', b.id)
  if (b.enabled === false) return s.put('vacancy', v.id, { ...v, stageFollowUp: null })
  const q = objectiveQuestion(s, v, b.question)
  requireThat(q, 'Choose an objective screening question attached to this vacancy', 409)
  const rule = {
    version: uid(), stage: b.stage, question: q.question, questionVersion: q.version, questionText: q.text,
    when: screeningCondition(q, b.when), owner: email(b.owner, 'Task owner'), note: text(b.note, 'Task note', 1000),
    dueDays: integer(b.dueDays ?? 0, 'Calendar days until due', 0, 365), by: a.email, at: now(),
  }
  validateStageFollowUp(s, v, rule)
  return s.put('vacancy', v.id, { ...v, stageFollowUp: rule })
}

export function validateStageFollowUp(s: State, v: Data, rule: Data) {
  requireThat(v.stages.some((stage: Data) => stage.id === rule.stage), 'Choose a stage of this vacancy')
  const q = objectiveQuestion(s, v, rule.question)
  requireThat(q && q.version === rule.questionVersion, 'The objective screening question changed or was detached; save a new rule version', 409)
  requireThat(stageFollowUpOwner(s, v, rule.owner), 'Choose an active hiring team member who manages this vacancy', 409)
}

export function runStageFollowUp(s: State, a: Actor, v: Data, app: Data, event: Data) {
  const rule = v.stageFollowUp
  if (!rule || v.imported || v.status === 'closed' || rule.stage !== event.to || !Array.isArray(app.answers)) return
  const answer = app.answers.find((x: Data) => x.objective && x.question === rule.question && x.version === rule.questionVersion)
  if (!matches(rule.when, answer)) return
  const question = objectiveQuestion(s, v, rule.question)
  if (!question || question.version !== rule.questionVersion) return
  const owner = stageFollowUpOwner(s, v, rule.owner)
  if (owner) stageFollowUpTask(s, a, app, event, owner, rule)
}
