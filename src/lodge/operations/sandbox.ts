import type { State } from '../core/state'
import { can, managesVacancy, requireAdmin } from '../core/access'
import { canonical, list, now, requireThat, sha256, text, uid, type Actor, type Data } from '../core/types'
import { changesOnlyStageFollowUp, changesStageFollowUp, configuration, configurationImpact, editConfiguration, installConfiguration, installStageFollowUp, settingsJob, sourceStamp, validateConfiguration } from './configuration'
import { requireStageFollowUpAdmin, validateStageFollowUp } from '../records/stage-follow-ups'
import { selection, trial } from './trial'
import { requireProviderPlan } from './providers'

function open(s: State, a: Actor, id: unknown) {
  const box = s.get('workflow-sandbox', id, 'sandbox')
  settingsJob(s, a, box.vacancy)
  return box
}

function trialConfiguration(box: Data, live: Data) {
  // An unrelated sandbox, including one saved before follow-ups existed, cannot replace a live rule.
  return box.edits.some((edit: Data) => edit.op === 'stage-follow-up') ? box.config : { ...box.config, stageFollowUp: live.stageFollowUp }
}

export async function createSandbox(s: State, a: Actor, b: Data) {
  const v = settingsJob(s, a, b.vacancy)
  const selected = selection(s, a, v.id, b)
  const record = s.put('workflow-sandbox', uid(), { name: text(b.name, 'Sandbox name', 100), vacancy: v.id, config: configuration(s, v.id), selection: selected, edits: [], status: 'draft', createdBy: a.email, createdAt: now() })
  s.audit(a, 'sandbox-cloned', 'vacancy:' + v.id, { sandbox: record.id, mode: selected.mode, cases: selected.samples.length })
  return record
}

export function editSandbox(s: State, a: Actor, b: Data) {
  const box = open(s, a, b.id)
  requireThat(box.status !== 'deployed', 'Rollback the deployed configuration before changing this sandbox', 409)
  const edits = list(b.edits, 'Configuration changes', 30, raw => { requireThat(raw && typeof raw === 'object', 'Give a configuration change'); return raw as Data })
  const isolated = s.clone()
  installConfiguration(isolated, box.vacancy, trialConfiguration(box, configuration(s, box.vacancy)))
  // Editing a trial is permitted while the source is published; production keeps LDG-002's publication lock.
  const v = isolated.get('vacancy', box.vacancy)
  isolated.put('vacancy', v.id, { ...v, status: 'draft' })
  editConfiguration(isolated, a, v.id, edits)
  const config = configuration(isolated, v.id)
  const record = s.put('workflow-sandbox', box.id, { ...box, config, edits: [...box.edits, ...edits], status: 'draft', preview: null, updatedAt: now() })
  s.audit(a, 'sandbox-edited', 'vacancy:' + v.id, { sandbox: box.id, changes: edits.map(e => e.op) })
  return record
}

export async function previewSandbox(s: State, a: Actor, b: Data) {
  const box = open(s, a, b.id)
  requireThat(box.status !== 'deployed', 'This version is already deployed', 409)
  // Revalidate edits with today's source definitions and current permissions.
  const isolated = s.clone(), v = isolated.get('vacancy', box.vacancy)
  const current = configuration(s, v.id), config = trialConfiguration(box, current)
  const stageFollowUpOnly = changesOnlyStageFollowUp(current, config)
  isolated.put('vacancy', v.id, { ...v, status: 'draft' })
  if (stageFollowUpOnly) {
    reviewStageFollowUp(s, a, v, config)
    installStageFollowUp(isolated, v.id, config.stageFollowUp ?? null)
  } else {
    validateConfiguration(isolated, a, v.id, config)
    installConfiguration(isolated, v.id, config)
  }
  const selected = box.selection
  const followUp = config.stageFollowUp
  const inputs = b.tryStageFollowUp === true && followUp ? { ...selected, samples: selected.samples.map((sample: Data) => ({ ...sample, move: sample.move ?? { to: followUp.stage, reason: 'Trial stage entry' } })) } : selected
  const impact: Data = await trial(isolated, a, v.id, inputs, { replayHistoricalIntake: !stageFollowUpOnly })
  impact.changes = configurationImpact(s, current, config, a)
  const source = await sourceStamp(s), configVersion = await sha256(canonical(config))
  const token = await sha256(canonical({ sandbox: box.id, configVersion, source, selection: inputs, impact }))
  const preview = { token, source, configVersion, impact, at: now() }
  s.put('workflow-sandbox', box.id, { ...box, config, status: 'review', preview })
  s.audit(a, 'sandbox-previewed', 'vacancy:' + v.id, { sandbox: box.id, token })
  return preview
}

function reviewStageFollowUp(s: State, a: Actor, v: Data, config: Data) {
  requireStageFollowUpAdmin(a)
  if (config.stageFollowUp) validateStageFollowUp(s, v, config.stageFollowUp)
}

export async function deploySandbox(s: State, a: Actor, b: Data) {
  const box = open(s, a, b.id), v = settingsJob(s, a, box.vacancy)
  requireThat(b.confirmProduction === true, 'Explicitly approve deploying this reviewed configuration to production')
  requireThat(box.status === 'review' && box.preview && b.token === box.preview.token, 'Review this exact sandbox version before deploying', 409)
  requireThat(await sourceStamp(s) === box.preview.source && await sha256(canonical(box.config)) === box.preview.configVersion, 'The source or configuration changed; preview again', 409)
  const previous = configuration(s, v.id), stageFollowUpOnly = changesOnlyStageFollowUp(previous, box.config)
  requireThat(!changesStageFollowUp(trialConfiguration(box, previous), box.config), 'The live stage follow-up changed; preview again', 409)
  requireThat(stageFollowUpOnly || v.status !== 'open', 'Unpublish the vacancy before deploying configuration; then preview again', 409)
  const followUpDeployment = changesStageFollowUp(previous, box.config) ? uid() : undefined
  if (stageFollowUpOnly) {
    reviewStageFollowUp(s, a, v, box.config)
    installStageFollowUp(s, v.id, box.config.stageFollowUp ?? null, followUpDeployment)
  } else {
    for (const connector of box.config.workflowConnectors ?? []) requireProviderPlan(s, connector)
    validateConfiguration(s, a, v.id, box.config)
    installConfiguration(s, v.id, box.config, followUpDeployment)
  }
  if (canonical(previous.applicationEmailTiming) !== canonical(box.config.applicationEmailTiming)) {
    const current = s.get('vacancy', v.id)
    s.put('vacancy', v.id, { ...current, applicationEmailTimingBy: a.email })
  }
  const record = s.put('workflow-sandbox', box.id, { ...box, status: 'deployed', previous, followUpDeployment, previousFollowUpDeployment: v.stageFollowUpDeployment ?? null,
    deployedBy: a.email, deployedAt: now(), rollbackStamp: stageFollowUpOnly ? null : await sourceStamp(s, true),
    rollbackStampWithoutFollowUp: !stageFollowUpOnly && followUpDeployment ? await sourceStamp(s, true, v.id) : null, followUpRolledBackAt: null })
  s.audit(a, 'sandbox-config-deployed', 'vacancy:' + v.id, { sandbox: box.id, token: b.token })
  return record
}

export async function rollbackSandbox(s: State, a: Actor, b: Data) {
  const box = open(s, a, b.id), v = settingsJob(s, a, box.vacancy)
  requireThat(box.status === 'deployed' && box.previous, 'This sandbox has no deployed configuration to undo', 409)
  const stageFollowUpOnly = changesOnlyStageFollowUp(box.previous, box.config)
  if (stageFollowUpOnly || b.stageFollowUpOnly === true) {
    // A live move doesn't invalidate a rollback that only changes the rule.
    // The deployment ID prevents overwriting a newer activation of the same rule.
    requireStageFollowUpAdmin(a)
    requireThat(box.followUpDeployment && !box.followUpRolledBackAt && v.stageFollowUpDeployment === box.followUpDeployment, 'This deployment no longer controls the active stage follow-up', 409)
    installStageFollowUp(s, v.id, box.previous.stageFollowUp ?? null, box.previousFollowUpDeployment)
    if (!stageFollowUpOnly) {
      s.audit(a, 'sandbox-stage-follow-up-rolled-back', 'vacancy:' + v.id, { sandbox: box.id })
      return s.put('workflow-sandbox', box.id, { ...box, followUpRolledBackAt: now() })
    }
  } else {
    await rollbackConfiguration(s, a, v, box)
  }
  const record = s.put('workflow-sandbox', box.id, { ...box, status: 'rolled-back', previous: null, preview: null, rolledBackBy: a.email, rolledBackAt: now() })
  s.audit(a, 'sandbox-config-rolled-back', 'vacancy:' + v.id, { sandbox: box.id })
  return record
}

async function rollbackConfiguration(s: State, a: Actor, v: Data, box: Data) {
  requireThat(v.status !== 'open', 'Unpublish the vacancy before rollback', 409)
  if (box.followUpRolledBackAt) {
    requireThat((v.stageFollowUpDeployment ?? null) === box.previousFollowUpDeployment && !changesStageFollowUp(v, box.previous), 'The active stage follow-up changed; review a new sandbox before overwriting it', 409)
  }
  const stamp = box.followUpRolledBackAt ? box.rollbackStampWithoutFollowUp : box.rollbackStamp
  requireThat(await sourceStamp(s, true, box.followUpRolledBackAt ? v.id : undefined) === stamp, 'Hiring records changed after deployment; review a new sandbox instead of overwriting them', 409)
  if (canonical(v.approvalChain) !== canonical(box.previous.approvalChain) || canonical(v.approvalRouting) !== canonical(box.previous.approvalRouting)) validateConfiguration(s, a, v.id, box.previous)
  // Rule authoring and rollback retain the same admin boundary.
  if (canonical(configuration(s, v.id).applicationEmailTiming) !== canonical(box.previous.applicationEmailTiming)) {
    requireAdmin(a); requireThat(!a.agent, 'A human must review status timing', 403)
    validateConfiguration(s, a, v.id, box.previous)
  }
  if (canonical(configuration(s, v.id).rules) !== canonical(box.previous.rules)) requireAdmin(a)
  if (changesStageFollowUp(v, box.previous)) requireStageFollowUpAdmin(a)
  if (canonical(v.workflowConnectors ?? []) !== canonical(box.previous.workflowConnectors)) requireAdmin(a)
  for (const connector of box.previous.workflowConnectors ?? []) requireProviderPlan(s, connector)
  const restricted = (config: Data) => (config.customSchema ?? []).filter((f: Data) => f.restricted)
  if (canonical(restricted(configuration(s, v.id))) !== canonical(restricted(box.previous))) requireAdmin(a)
  // The prior configuration was valid when captured; the exact content stamp fences all intervening facts.
  installConfiguration(s, v.id, box.previous, box.previousFollowUpDeployment)
}

/** Historical selection is retained only by id; live visibility still controls every read. */
export function sandboxesView(s: State, a: Actor) {
  return s.all('workflow-sandbox').filter(box => {
    const v = s.find('vacancy', box.vacancy)
    return v && managesVacancy(a, v) && can(s, a, v, 'settings') && box.selection.samples.every((sample: Data) => !sample.application || !!s.find('application', sample.application) && (() => { try { selection(s, a, v.id, { mode: 'historical', samples: [sample] }); return true } catch { return false } })())
  })
}
