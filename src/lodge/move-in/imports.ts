import { applyD1ImportBatches, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals, readD1ImportUndoReport, resumeD1Import, undoD1Import, type D1ImportContext, type ImportPlan } from '../../modules/import-kit/src/d1/index'
import { fieldTemplate } from '../fields/imports'
import type { State } from '../core/state'
import { authority } from '../core/store'
import { base64ToBytes, Fault, requireThat, text, type Actor, type Data } from '../core/types'
import { retentionUntil } from '../records/candidates'
import { buildGreenhouse, MAPPING_VERSION as GREENHOUSE_VERSION, NAMESPACE as GREENHOUSE } from './greenhouse'
import { lodgeTargets } from './target'
import { MAPPING_VERSION as WORKABLE_VERSION, NAMESPACE as WORKABLE, buildWorkable } from './workable'

// Move-in through Base import-kit's D1 journal: a preview that writes
// nothing, a commit bound to the exact previewed fingerprint, bounded batches
// with explicit resume, and conflict-preserving undo. Jobs belong to the owner
// who started them; every batch re-checks that owner's live session in SQL.

type Source = typeof WORKABLE | typeof GREENHOUSE
const context = (db: D1Database, a: Actor, source: Source, dependency?: { kind: string; id: string; revision: string | null }): D1ImportContext => ({
  destination: 'main', namespace: source, mappingVersion: source === GREENHOUSE ? GREENHOUSE_VERSION : WORKABLE_VERSION, reversalPolicy: 'preserve-conflicts',
  storage: { database: db as any, targets: lodgeTargets },
  authorization: { principalId: a.id, predicate: () => {
    const auth = authority(a, true)
    if (!dependency) return auth as any
    return {
      sql: `(${auth.sql}) AND (SELECT revision FROM l_records WHERE kind=? AND id=?) IS ?`,
      params: [...auth.params, dependency.kind, dependency.id, dependency.revision],
    } as any
  } },
  batchSize: 50, maxBatches: 4,
})

function summary(plan: ImportPlan) {
  return {
    fingerprint: plan.fingerprint, counts: plan.counts,
    rejected: plan.entries.filter(e => e.rejection).map(e => ({ kind: e.source.kind, sourceId: e.source.sourceId, location: e.source.location, reason: e.rejection })),
    diagnostics: plan.diagnostics.map(d => ({ severity: d.severity, code: d.code, message: d.message })),
    artifacts: plan.source.artifacts.map(a => ({ name: a.name, sha256: a.sha256, size: a.size })),
  }
}

async function planFor(db: D1Database, a: Actor, b: Data, state: State) {
  const filename = text(b.filename, 'Package file name', 200)
  const source = b.source === undefined ? WORKABLE : b.source
  requireThat(source === WORKABLE || source === GREENHOUSE, 'Choose Workable or Greenhouse')
  requireThat(typeof b.base64 === 'string' && b.base64.length > 0, 'Choose the export ZIP')
  requireThat(source === WORKABLE || !b.fieldTemplate, 'Typed field mappings apply to Workable CSV exports')
  const template = b.fieldTemplate ? fieldTemplate(state.get('vacancy', b.fieldTemplate)) : undefined
  const fence = template ? { kind: 'vacancy', id: template.id, revision: state.revisionOf('vacancy', template.id) } : undefined
  const bytes = base64ToBytes(b.base64)
  const built = source === GREENHOUSE
    ? await buildGreenhouse(filename, bytes, timestamp => retentionUntil(state, undefined, timestamp))
    : await buildWorkable(filename, bytes, retentionUntil(state), new Date().toISOString().slice(0, 10), template)
  const ctx = context(db, a, source, fence)
  const plan = await planD1Import(built.source, built.mapping, ctx)
  // A new retention policy changes the preview, while the same ZIP still
  // belongs to the first reviewed job and its original retention decisions.
  const packageKey = 'packageSha256' in built.source ? `${ctx.mappingVersion}:${built.source.packageSha256}` : null
  return { report: built.report, ctx, plan, packageKey }
}

const kitError = (error: unknown) => {
  if (error instanceof Fault) return error
  const message = String((error as Error)?.message ?? error)
  // Kit refusals are named conditions (changed authority, edits, busy targets), never retried here.
  return new Fault(409, 'The import could not continue: ' + message.split('\n')[0].slice(0, 300))
}

export async function imports(db: D1Database, a: Actor, op: string, b: Data, state: State) {
  requireThat(a.owner && !a.agent, 'Only the owner moves data in', 403)
  try {
    if (op === 'preview') {
      const { plan, report } = await planFor(db, a, b, state)
      return { plan: summary(plan), report }
    }
    if (op === 'commit') {
      const { plan, report, ctx, packageKey } = await planFor(db, a, b, state)
      // The fingerprint key also recognizes exact replays of earlier batches.
      const prior = packageKey && await db.prepare('SELECT id,fingerprint FROM ik_jobs WHERE destination=? AND principal_id=? AND namespace=? AND mapping_version=? AND operation_key IN (?,?) ORDER BY rowid LIMIT 1')
        .bind(ctx.destination, a.id, ctx.namespace, ctx.mappingVersion, packageKey, plan.fingerprint).first<{ id: string; fingerprint: string }>()
      requireThat(b.fingerprint === plan.fingerprint || (prior && b.fingerprint === prior.fingerprint), 'The package or mapping changed since your preview; preview it again', 409)
      const creation = ctx.namespace === GREENHOUSE
        ? context(db, a, GREENHOUSE, { kind: 'business', id: 'main', revision: state.revisionOf('business', 'main') })
        : ctx
      const job = prior || await createD1ImportJob(plan, { ...creation, reviewedFingerprint: plan.fingerprint, operationKey: packageKey ?? plan.fingerprint })
      return { job: await applyD1ImportBatches(job.id, ctx), report }
    }
    requireThat(typeof b.id === 'string', 'Choose an import batch')
    const row = await db.prepare("SELECT namespace FROM ik_jobs WHERE destination='main' AND principal_id=? AND id=? AND namespace IN (?,?)").bind(a.id, b.id, WORKABLE, GREENHOUSE).first<{ namespace: Source }>()
    requireThat(row, 'Import batch not found', 404)
    const ctx = context(db, a, row.namespace)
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
  if (!a.owner || a.agent) return []
  const { results } = await db.prepare("SELECT id,namespace AS source,principal_id AS principalId,state,checkpoint,total,error FROM ik_jobs WHERE destination='main' AND namespace IN (?,?) ORDER BY rowid DESC").bind(WORKABLE, GREENHOUSE).all<Data>()
  const commits = new Map(s.all('audit').filter(e => e.action === 'import-commit').map(e => [e.record.slice('import:'.length), e]))
  return results.map(j => ({ ...j, mine: j.principalId === a.id, package: commits.get(j.id)?.package ?? null, startedAt: commits.get(j.id)?.at ?? null }))
}
