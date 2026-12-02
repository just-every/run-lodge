import { canonicalJson, sha256, applyD1ImportBatches, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals, readD1ImportUndoReport, resumeD1Import, undoD1Import, type D1ImportContext, type ImportPlan } from '../../modules/import-kit/src/d1/index'
import { fieldTemplate } from '../fields/imports'
import type { State } from '../core/state'
import { authority } from '../core/store'
import { base64ToBytes, Fault, requireThat, text, type Actor, type Data } from '../core/types'
import { lodgeTargets } from './target'
import { MAPPING_VERSION, NAMESPACE, buildWorkable } from './workable'
import { buildGreenhouse, GREENHOUSE, GREENHOUSE_MAPPING } from './greenhouse'
import { retentionUntil } from '../records/candidates'
import { retentionIsSet } from '../records/people'

// Move-in through Base import-kit's D1 journal: a preview that writes
// nothing, a commit bound to the exact previewed fingerprint, bounded batches
// with explicit resume, and conflict-preserving undo. Jobs belong to the owner
// who started them; every batch re-checks that owner's live session in SQL.

const context = (db: D1Database, a: Actor, source: string, fence?: { kind: 'vacancy' | 'business'; id: string; revision: string | null }): D1ImportContext => ({
  destination: 'main', namespace: source, mappingVersion: source === GREENHOUSE ? GREENHOUSE_MAPPING : MAPPING_VERSION, reversalPolicy: 'preserve-conflicts',
  storage: { database: db as any, targets: lodgeTargets },
  authorization: { principalId: a.id, predicate: () => {
    const auth = authority(a, true)
    return fence ? { sql: `(${auth.sql}) AND EXISTS(SELECT 1 FROM l_records WHERE kind=? AND id=? AND revision=?)`, params: [...auth.params, fence.kind, fence.id, fence.revision] } as any : auth as any
  } },
  batchSize: 50, maxBatches: 4,
})

function summary(plan: ImportPlan, fingerprint: string) {
  return {
    fingerprint, counts: plan.counts,
    rejected: plan.entries.filter(e => e.rejection).map(e => ({ kind: e.source.kind, sourceId: e.source.sourceId, location: e.source.location, reason: e.rejection })),
    diagnostics: plan.diagnostics.map(d => ({ severity: d.severity, code: d.code, message: d.message, kind: d.kind, sourceId: d.sourceId, location: d.location, field: d.field })),
    artifacts: plan.source.artifacts.map(a => ({ name: a.name, sha256: a.sha256, size: a.size })),
  }
}

async function planFor(db: D1Database, a: Actor, b: Data, state: State) {
  const filename = text(b.filename, 'Package file name', 200)
  requireThat(typeof b.base64 === 'string' && b.base64.length > 0, 'Choose an export ZIP')
  const source = b.source === undefined ? NAMESPACE : b.source
  requireThat(source === NAMESPACE || source === GREENHOUSE, 'Choose Workable or Greenhouse as the import source')
  let bytes: Uint8Array
  try { bytes = base64ToBytes(b.base64) } catch { throw new Fault(400, 'Send the export ZIP as base64') }
  if (source === GREENHOUSE) {
    requireThat(!b.fieldTemplate, 'The Workable field template does not apply to a Harvest ZIP')
    const days = state.find('business', 'main')?.retentionDays
    requireThat(retentionIsSet(days), 'Ask the owner to set the applicant data retention period under People → Business before importing candidates.', 409)
    const ctx = context(db, a, source, { kind: 'business', id: 'main', revision: state.revisionOf('business', 'main') })
    const built = await buildGreenhouse(filename, bytes, days)
    const plan = await planD1Import(built.source, built.mapping, ctx)
    // The journal hashes the planned effects. The owner's review also covers the
    // named ZIP, including supplied files that cannot enter that journal.
    const fingerprint = sha256(canonicalJson([filename, sha256(bytes), plan.fingerprint]))
    return { ctx, report: built.report, plan, fingerprint }
  }
  const template = b.fieldTemplate ? fieldTemplate(state.get('vacancy', b.fieldTemplate)) : undefined
  const ctx = context(db, a, source, template ? { kind: 'vacancy', id: template.id, revision: state.revisionOf('vacancy', template.id) } : undefined)
  const built = await buildWorkable(filename, bytes, retentionUntil(state), new Date().toISOString().slice(0, 10), template)
  const plan = await planD1Import(built.source, built.mapping, ctx)
  return { ctx, report: built.report, plan, fingerprint: plan.fingerprint }
}

const kitError = (error: unknown) => {
  if (error instanceof Fault) return error
  const message = String((error as Error)?.message ?? error)
  // Kit refusals are named conditions (changed authority, edits, busy targets), never retried here.
  return new Fault(409, 'The import could not continue: ' + message.split('\n')[0].slice(0, 300))
}

export async function imports(db: D1Database, a: Actor, op: string, b: Data, state: State) {
  requireThat(a.owner, 'Only the owner moves data in', 403)
  try {
    if (op === 'preview') {
      const { plan, report, fingerprint } = await planFor(db, a, b, state)
      return { plan: summary(plan, fingerprint), report }
    }
    if (op === 'commit') {
      const { plan, report, ctx, fingerprint } = await planFor(db, a, b, state)
      requireThat(b.fingerprint === fingerprint, 'The package or mapping changed since your preview; preview it again', 409)
      const job = await createD1ImportJob(plan, { ...ctx, reviewedFingerprint: plan.fingerprint, operationKey: plan.fingerprint })
      return { job: await applyD1ImportBatches(job.id, ctx), report }
    }
    requireThat(typeof b.id === 'string', 'Choose an import batch')
    const source = await db.prepare("SELECT namespace FROM ik_jobs WHERE id=? AND destination='main' AND namespace IN (?,?)").bind(b.id, NAMESPACE, GREENHOUSE).first<string>('namespace')
    requireThat(source, 'Import batch not found', 404)
    const ctx = context(db, a, source)
    if (op === 'resume') return { job: await resumeD1Import(b.id, ctx) }
    if (op === 'undo') return { job: await undoD1Import(b.id, ctx) }
    if (op === 'status') {
      const originals = await readD1ImportOriginals(b.id, ctx)
      return {
        job: await readD1ImportJob(b.id, ctx), undo: await readD1ImportUndoReport(b.id, ctx),
        originals: originals.map(o => ({ kind: o.kind, name: o.name, sha256: o.sha256, size: o.size, status: o.original.status })),
      }
    }
  } catch (error) { throw kitError(error) }
  throw new Fault(404, 'Unknown import action')
}

/** The owner's batches, newest first, without plan contents; each named by the package and day its commit recorded. */
export async function importJobs(db: D1Database, a: Actor, s: State) {
  if (!a.owner) return []
  const { results } = await db.prepare("SELECT id,namespace AS source,principal_id AS principalId,state,checkpoint,total,error FROM ik_jobs WHERE destination='main' AND namespace IN (?,?) ORDER BY rowid DESC").bind(NAMESPACE, GREENHOUSE).all<Data>()
  const commits = new Map(s.all('audit').filter(e => e.action === 'import-commit').map(e => [e.record.slice('import:'.length), e]))
  return results.map(j => ({ ...j, mine: j.principalId === a.id, package: commits.get(j.id)?.package ?? null, startedAt: commits.get(j.id)?.at ?? null }))
}

/** Original Harvest records may contain private notes, custom fields and access history. */
export function greenhouseRecords(s: State, a: Actor) {
  return a.owner && !a.agent ? s.all('greenhouse-record') : []
}
