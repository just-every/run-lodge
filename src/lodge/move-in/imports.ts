import { applyD1ImportBatches, createD1ImportJob, planD1Import, readD1ImportJob, readD1ImportOriginals, readD1ImportUndoReport, resumeD1Import, sha256, undoD1Import, type D1ImportContext, type ImportPlan } from '../../modules/import-kit/src/d1/index'
import { fieldTemplate } from '../fields/imports'
import type { State } from '../core/state'
import { authority } from '../core/store'
import { base64ToBytes, Fault, requireThat, text, type Actor, type Data } from '../core/types'
import { lodgeTargets } from './target'
import * as workable from './workable'
import * as lever from './lever'
import * as greenhouse from './greenhouse'
import * as greenhouseHarvest from './greenhouse-harvest'
import { readZip, type ZipEntry } from './zip'
import { retentionUntil } from '../records/candidates'

const IMPORTERS = { workable, lever, greenhouse }
type Importer = (typeof IMPORTERS)[keyof typeof IMPORTERS] | typeof greenhouseHarvest

function importerFor(value: unknown): Importer {
  requireThat(typeof value === 'string' && Object.hasOwn(IMPORTERS, value), 'Choose a supported import source')
  return IMPORTERS[value as keyof typeof IMPORTERS]
}

// Move-in through Base import-kit's D1 journal: a preview that writes
// nothing, a commit bound to the exact previewed fingerprint, bounded batches
// with explicit resume, and conflict-preserving undo. Jobs belong to the owner
// who started them; every batch re-checks that owner's live session in SQL.

type ImportFence = { kind: 'vacancy' | 'business'; id: string; revision: string | null }

const context = (db: D1Database, a: Actor, importer: Importer, fence?: ImportFence): D1ImportContext => ({
  destination: 'main', namespace: importer.NAMESPACE, mappingVersion: importer.MAPPING_VERSION, reversalPolicy: 'preserve-conflicts',
  storage: { database: db as any, targets: lodgeTargets },
  authorization: { principalId: a.id, predicate: () => {
    const auth = authority(a, true)
    return fence ? { sql: `(${auth.sql}) AND (SELECT revision FROM l_records WHERE kind=? AND id=?) IS ?`, params: [...auth.params, fence.kind, fence.id, fence.revision] } as any : auth as any
  } },
  batchSize: 50, maxBatches: 4,
})

function summary(plan: ImportPlan, fingerprint: string) {
  return {
    fingerprint, counts: plan.counts,
    rejected: plan.entries.filter(e => e.rejection).map(e => ({ kind: e.source.kind, sourceId: e.source.sourceId, location: e.source.location, reason: e.rejection })),
    diagnostics: plan.diagnostics.map(d => ({ severity: d.severity, code: d.code, message: d.message })),
    artifacts: plan.source.artifacts.map(a => ({ name: a.name, sha256: a.sha256, size: a.size })),
  }
}

async function planFor(db: D1Database, a: Actor, b: Data, retainUntil: string, state: State) {
  let importer = b.source === undefined ? workable : importerFor(b.source)
  const filename = text(b.filename, 'Package file name', 200)
  requireThat(typeof b.base64 === 'string' && b.base64.length > 0, 'Choose the export file')
  requireThat(!b.fieldTemplate || importer === workable, 'Typed field mapping is available for Workable exports')
  const template = b.fieldTemplate ? fieldTemplate(state.get('vacancy', b.fieldTemplate)) : undefined
  const business = importer === workable ? undefined : state.find('business', 'main')
  const fence: ImportFence | undefined = template ? { kind: 'vacancy', id: template.id, revision: state.revisionOf('vacancy', template.id) }
    : importer !== workable ? { kind: 'business', id: 'main', revision: state.revisionOf('business', 'main') }
    : undefined
  const bytes = base64ToBytes(b.base64)
  let greenhouseEntries: ZipEntry[] = []
  if (importer === greenhouse) {
    requireThat(bytes.length <= 20_000_000, 'Packages may be at most 20 MB', 413)
    greenhouseEntries = await readZip(bytes)
    const hasCsvOrganization = greenhouseEntries.some(entry => /(^|\/)organizations\.csv$/i.test(entry.name))
    const hasHarvestCollection = greenhouseEntries.some(entry => ['jobs.json', 'candidates.json', 'applications.json'].includes(entry.name))
    if (!hasCsvOrganization && hasHarvestCollection) importer = greenhouseHarvest
  }
  const built = importer === workable
    ? await workable.buildWorkable(filename, bytes, retainUntil, new Date().toISOString().slice(0, 10), template)
    : importer === lever
      ? await lever.buildLever(filename, bytes, business?.retentionDays ?? 365)
      : importer === greenhouseHarvest
        ? await greenhouseHarvest.buildGreenhouse(filename, bytes, greenhouseEntries, timestamp => retentionUntil(state, undefined, timestamp))
        : await greenhouse.buildGreenhouse(filename, bytes, greenhouseEntries, business?.retentionDays ?? 365)
  const ctx = context(db, a, importer, fence)
  const plan = await planD1Import(built.source, built.mapping, ctx)
  if (importer === workable) return { report: built.report, plan, ctx, fingerprint: plan.fingerprint, operationKey: plan.fingerprint }
  // Bind the preview to the whole upload, including omitted files.
  const digest = sha256(bytes)
  const harvest = importer === greenhouseHarvest
  const fingerprint = harvest ? plan.fingerprint : sha256(plan.fingerprint + ':' + digest)
  const operationKey = (harvest ? importer.MAPPING_VERSION : importer.NAMESPACE) + ':' + digest
  const prior = await db.prepare("SELECT id,fingerprint FROM ik_jobs WHERE destination='main' AND namespace=? AND mapping_version=? AND principal_id=? AND operation_key=?")
    .bind(importer.NAMESPACE, importer.MAPPING_VERSION, a.id, operationKey).first<{ id: string; fingerprint: string }>()
  if (prior) built.report.notes.push(importer !== lever
    ? 'This ZIP already has a batch. Committing it again returns that batch and keeps its original mapping.'
    : 'This upload already has a batch. Committing it again uses the original batch and mapping.')
  return { report: built.report, plan, ctx, fingerprint, operationKey, prior, replayFingerprint: harvest ? prior?.fingerprint : undefined }
}

const kitError = (error: unknown) => {
  if (error instanceof Fault) return error
  const message = String((error as Error)?.message ?? error)
  // Kit refusals are named conditions (changed authority, edits, busy targets), never retried here.
  return new Fault(409, 'The import could not continue: ' + message.split('\n')[0].slice(0, 300))
}

async function batchContext(db: D1Database, a: Actor, id: string) {
  const batch = await db.prepare("SELECT namespace, mapping_version FROM ik_jobs WHERE id=? AND destination='main' AND principal_id=?").bind(id, a.id).first<{ namespace: string; mapping_version: string }>()
  requireThat(batch && Object.hasOwn(IMPORTERS, batch.namespace), 'Import batch not found', 409)
  const importer = batch.namespace === greenhouseHarvest.NAMESPACE && batch.mapping_version === greenhouseHarvest.MAPPING_VERSION
    ? greenhouseHarvest : importerFor(batch.namespace)
  return context(db, a, importer)
}

export async function importOriginal(db: D1Database, a: Actor, id: string, digest: string) {
  requireThat(a.owner && !a.agent, 'Only the owner moves data in', 403)
  try {
    const ctx = await batchContext(db, a, id)
    requireThat(ctx.namespace === lever.NAMESPACE, 'Import file not found', 404)
    const originals = await readD1ImportOriginals(id, ctx)
    const file = originals.find(o => o.kind === 'artifact' && o.sha256 === digest)
    requireThat(file?.original.status === 'retained', 'Import file not found', 404)
    return { name: file.name, bytes: base64ToBytes(file.original.base64) }
  } catch (error) { throw kitError(error) }
}

export async function imports(db: D1Database, a: Actor, op: string, b: Data, retainUntil: string, state: State) {
  requireThat(a.owner && !a.agent, 'Only the owner moves data in', 403)
  try {
    if (op === 'preview') {
      const { plan, report, fingerprint } = await planFor(db, a, b, retainUntil, state)
      return { plan: summary(plan, fingerprint), report }
    }
    if (op === 'commit') {
      const { plan, report, ctx, fingerprint, operationKey, prior, replayFingerprint } = await planFor(db, a, b, retainUntil, state)
      requireThat(b.fingerprint === fingerprint || (replayFingerprint && b.fingerprint === replayFingerprint), 'The package or mapping changed since your preview; preview it again', 409)
      if (prior && prior.fingerprint !== plan.fingerprint) {
        const job = await readD1ImportJob(prior.id, ctx)
        return { job: replayFingerprint && ['queued', 'applying', 'failed'].includes(job.state) ? await applyD1ImportBatches(job.id, ctx) : job, report }
      }
      const job = await createD1ImportJob(plan, { ...ctx, reviewedFingerprint: plan.fingerprint, operationKey })
      return { job: ['queued', 'applying', 'failed', 'completed'].includes(job.state) ? await applyD1ImportBatches(job.id, ctx) : job, report }
    }
    requireThat(typeof b.id === 'string', 'Choose an import batch')
    const ctx = await batchContext(db, a, b.id)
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
  const namespaces = Object.keys(IMPORTERS)
  const { results } = await db.prepare(`SELECT id,namespace AS source,principal_id AS principalId,state,checkpoint,total,error FROM ik_jobs WHERE destination='main' AND namespace IN (${namespaces.map(() => '?').join(',')}) ORDER BY rowid DESC`).bind(...namespaces).all<Data>()
  const commits = new Map(s.all('audit').filter(e => e.action === 'import-commit').map(e => [e.record.slice('import:'.length), e]))
  return results.map(j => ({ ...j, mine: j.principalId === a.id, package: commits.get(j.id)?.package ?? null, startedAt: commits.get(j.id)?.at ?? null }))
}
