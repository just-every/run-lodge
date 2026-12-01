import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { BUSINESS, businessHarness } from './harness.mjs'
import { folderEntries, zip } from './zip.mjs'

const fixture = 'fixtures/lever-visual-insights'
const route = op => '/api/lodge/import/' + op
const upload = (filename, bytes) => ({ source: 'lever', filename, base64: bytes.toString('base64') })

test('MIG-002 Lever Visual Insights CSVs import private, reviewed history into one installation', async t => {
  const lodge = await businessHarness()
  t.after(() => lodge.close())
  const other = await businessHarness({ bindings: { OWNER_EMAIL: 'owner@second-company.example.test' } })
  t.after(() => other.close())
  const admin = await lodge.member('admin@example.test', ['admin'])
  await other.command('business', {
    ...BUSINESS, name: 'Second Company',
  })
  const unrelated = (await other.command('candidate', {
    name: 'Unrelated applicant', email: 'mia.nunez@example.test', source: 'Direct', consentBasis: 'manual',
  })).candidate

  const direct = upload('Opportunities.csv', await readFile(fixture + '/Opportunities.csv'))
  const files = await folderEntries(fixture)
  const pkg = upload('Lever history.zip', zip(files))
  const snapshot = async h => ({
    records: (await h.db.prepare('SELECT kind,id,revision,value FROM l_records ORDER BY kind,id').all()).results,
    jobs: (await h.db.prepare('SELECT id,namespace,state FROM ik_jobs ORDER BY id').all()).results,
  })
  const before = await snapshot(lodge)
  const otherBefore = await snapshot(other)

  assert.equal((await lodge.send(route('preview'), direct, admin)).status, 403)
  assert.equal((await lodge.send(route('preview'), direct, other.owner)).status, 401)
  const csv = await lodge.send(route('preview'), direct, lodge.owner)
  assert.equal(csv.status, 200, csv.text)
  assert.equal(csv.value.report.areas.vacancy, 2, 'the native Opportunities CSV alone infers the referenced postings')
  assert.ok(csv.value.report.omitted.some(item => item.file === 'Job Postings.csv'))
  const duplicateReport = upload('Mixed reports.zip', zip([
    ...files, { ...files.find(file => file.name === 'Opportunities.csv'), name: 'Another Opportunities.csv' },
  ]))
  const mixed = await lodge.send(route('preview'), duplicateReport, lodge.owner)
  assert.equal(mixed.status, 400)
  assert.match(mixed.value.error, /Include one Opportunities.csv report/)
  const unrelatedCsv = upload('Anything.csv', Buffer.from('name,email\nNot a Lever report,unknown@example.test'))
  assert.equal((await lodge.send(route('preview'), unrelatedCsv, lodge.owner)).status, 400)

  const preview = await lodge.send(route('preview'), { ...pkg, destination: 'second-company' }, lodge.owner)
  assert.equal(preview.status, 200, preview.text)
  const { plan, report } = preview.value
  assert.deepEqual(report.areas, { row: 7, vacancy: 3, candidate: 8, application: 8, 'stage-event': 2 })
  assert.equal(plan.counts.effects, 21)
  assert.equal(plan.counts.rejected, 7)
  assert.match(report.quarantined.map(row => `${row.line} ${row.reason}`).join('\n'), /19 Row has 3 fields/)
  for (const reason of [/no readable email/, /invalid UTC date/, /Contact Name/, /multiple Contact IDs/, /incomplete posting reference/]) {
    assert.ok(report.quarantined.some(row => reason.test(row.reason)), String(reason))
  }
  assert.ok(report.notes.some(note => /repeated opportunity/i.test(note)))
  assert.ok(report.notes.some(note => /general opportunities/.test(note)))
  assert.deepEqual(report.csvCoverage.find(table => table.file === 'Opportunities.csv'), {
    file: 'Opportunities.csv', rows: 17, unreadable: 1, originalRetained: true,
    unmapped: [{ column: 'Schools', populated: 3 }],
  })
  assert.deepEqual(await snapshot(lodge), before, 'preview leaves both native records and custody untouched')

  const commit = { ...pkg, fingerprint: plan.fingerprint, destination: 'second-company' }
  const changed = upload(pkg.filename, zip([...files, { name: 'Readme.txt', bytes: Buffer.from('Changed after preview') }]))
  assert.equal((await lodge.send(route('commit'), { ...commit, ...changed }, lodge.owner)).status, 409)
  assert.deepEqual(await snapshot(lodge), before, 'stale preview cannot commit')
  const committed = await lodge.send(route('commit'), commit, lodge.owner)
  assert.equal(committed.status, 200, committed.text)
  const { job } = committed.value
  assert.equal(job.state, 'completed', JSON.stringify(job))
  assert.equal(job.namespace, 'lever')

  const workspace = await lodge.state()
  assert.deepEqual(workspace.vacancies.map(v => v.title).sort(), [
    'Apprentice Site Coordinator', 'Chef d’équipe', 'Estimator, "Civil Works"',
  ])
  assert.ok(workspace.vacancies.every(v => v.status === 'imported' && v.confidential))
  const estimating = workspace.vacancies.find(v => v.title.startsWith('Estimator'))
  assert.match(estimating.description, /"design-build" bids\.\nReview the takeoff/)
  const mia = workspace.candidates.find(c => c.name === 'María “Mia” Núñez')
  assert.deepEqual([mia.email, mia.phone, mia.location, mia.consent.talentPool, mia.private],
    ['mia.nunez@example.test', '+1 718 555 0110', 'Queens, NY', false, true])
  assert.equal(workspace.candidates.filter(c => c.email === 'shared@example.test').length, 2, 'contact IDs distinguish two people sharing an email')
  const general = workspace.candidates.find(c => c.name === 'Samir Haddad')
  assert.deepEqual([general.email, general.phone, general.retainUntil], ['', '', '1970-01-01'])
  assert.ok(!workspace.applications.some(app => app.candidate === general.id))
  const miaApps = workspace.applications.filter(app => app.candidate === mia.id)
  assert.equal(miaApps.length, 2, 'repeated stage rows do not create more applications')
  const application = miaApps.find(app => app.vacancy === estimating.id)
  assert.deepEqual([application.status, application.outcome, application.sourceStage, application.source, application.submittedAt],
    ['imported', 'open-in-source', 'Phone Screen', 'Employee referral', '2025-03-05T17:54:08.000Z'])
  assert.deepEqual(application.history.map(event => [estimating.stages.find(stage => stage.id === event.to).name, event.at]),
    [['New Applicant', '2025-03-05T17:54:08.000Z'], ['Phone Screen', '2025-03-07T09:30:00.000Z']])
  assert.equal(application.history[1].from, application.history[0].to)
  assert.equal(workspace.applications.find(a => a.candidateName === 'Zoë Laurent').outcome, 'hired')
  assert.equal(workspace.applications.find(a => a.candidateName === '田中 直樹').disqualificationReason, 'Withdrew, accepted elsewhere')
  assert.equal(workspace.applications.find(a => a.candidateName === 'Harper Cho').outcome, 'unknown')
  assert.equal(workspace.members.length, 2, 'the import grants no access')
  assert.equal(workspace.importJobs.find(batch => batch.id === job.id).source, 'lever')
  assert.equal((await lodge.state(admin)).candidates.length, 0, 'a hiring admin without private access cannot read imported contacts')
  assert.equal((await lodge.state(admin)).importJobs.length, 0)
  const candidateExport = '/api/lodge/download/candidate/' + mia.id
  assert.equal((await lodge.send(candidateExport, undefined, admin)).status, 404)
  const exported = await lodge.send(candidateExport, undefined, lodge.owner)
  assert.equal(exported.status, 200, exported.text)
  assert.deepEqual(exported.value.application.map(app => app.id).sort(), miaApps.map(app => app.id).sort())
  assert.deepEqual(exported.value['stage-event'], application.history)
  assert.doesNotMatch((await lodge.send('/jobs')).text, /Civil Works|Chef d’équipe/)
  assert.match((await lodge.command('cutover-preview', { importedJob: estimating.id }, lodge.owner, 409)).error, /Workable/)

  assert.equal((await other.send(route('status'), { id: job.id }, other.owner)).status, 409)
  assert.equal((await other.send(route('undo'), { id: job.id }, other.owner)).status, 409)
  assert.deepEqual(await snapshot(other), otherBefore)
  assert.deepEqual((await other.state()).candidates.map(c => c.id), [unrelated.id])

  const applied = await snapshot(lodge)
  const replay = await lodge.send(route('commit'), commit, lodge.owner)
  assert.equal(replay.value.job.id, job.id)
  const replayed = await snapshot(lodge)
  assert.deepEqual(replayed.jobs, applied.jobs)
  assert.deepEqual(replayed.records.filter(r => r.kind !== 'audit'), applied.records.filter(r => r.kind !== 'audit'))

  const status = await lodge.send(route('status'), { id: job.id }, lodge.owner)
  assert.equal(status.status, 200, status.text)
  assert.deepEqual(status.value.originals.map(({ name, sha256, size }) => ({ name, sha256, size })).sort((a, b) => a.name.localeCompare(b.name)),
    [...plan.artifacts].sort((a, b) => a.name.localeCompare(b.name)))
  const opportunities = status.value.originals.find(file => file.name === 'Opportunities.csv')
  const originalPath = `/api/lodge/download/import/${job.id}/${opportunities.sha256}`
  assert.equal((await lodge.send(originalPath, undefined, admin)).status, 403)
  assert.equal((await lodge.send(originalPath, undefined, other.owner)).status, 401)
  assert.equal((await lodge.send(originalPath, undefined, lodge.owner, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await other.send(originalPath, undefined, other.owner)).status, 409)
  const original = await lodge.mf.dispatchFetch(lodge.origin + originalPath, { headers: { origin: lodge.origin, cookie: lodge.owner } })
  assert.equal(original.status, 200)
  assert.equal(original.headers.get('content-disposition'), 'attachment; filename="Opportunities.csv"')
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), await readFile(fixture + '/Opportunities.csv'))

  // A changed local retention policy cannot give an identical upload a new batch.
  await lodge.command('business', { ...BUSINESS, retentionDays: 730 })
  assert.equal((await lodge.send(route('commit'), commit, lodge.owner)).status, 409)
  const rechecked = await lodge.send(route('preview'), pkg, lodge.owner)
  assert.match(rechecked.value.report.notes.join(' '), /already has a batch/)
  const sameBatch = await lodge.send(route('commit'), { ...pkg, fingerprint: rechecked.value.plan.fingerprint }, lodge.owner)
  assert.equal(sameBatch.status, 200, sameBatch.text)
  assert.equal(sameBatch.value.job.id, job.id)
  assert.equal((await lodge.state()).candidates.find(c => c.id === mia.id).retainUntil, mia.retainUntil)

  await lodge.command('extend-retention', { candidate: mia.id, until: '2030-01-01', reason: 'Retention reviewed' })
  const undo = await lodge.send(route('undo'), { id: job.id }, lodge.owner)
  assert.equal(undo.status, 200, undo.text)
  const afterUndo = await lodge.state()
  assert.equal(afterUndo.applications.length + afterUndo.vacancies.length, 0)
  assert.deepEqual(afterUndo.candidates.map(c => [c.id, c.retainUntil]), [[mia.id, '2030-01-01']])
  const undone = await lodge.send(route('status'), { id: job.id }, lodge.owner)
  assert.ok(undone.value.undo.dispositions.some(row => row.targetId === mia.id && /retain|preserv/.test(row.disposition)))
  const afterUndoReplay = await lodge.send(route('commit'), { ...pkg, fingerprint: rechecked.value.plan.fingerprint }, lodge.owner)
  assert.equal(afterUndoReplay.status, 200, afterUndoReplay.text)
  assert.equal(afterUndoReplay.value.job.id, job.id)
  assert.deepEqual((await lodge.state()).candidates.map(c => c.id), [mia.id])

  const headers = 'Opportunity ID,Contact ID,Contact Name,Created At (UTC),Posting ID,Posting Title,Current Stage Name'
  const rows = Array.from({ length: 205 }, (_, i) => `batch-op-${i},batch-contact,Case Morgan,2025-10-01,batch-posting,Coordinator,Screen`)
  const large = upload('Opportunities.csv', Buffer.from([headers, ...rows].join('\n')))
  const largePreview = await lodge.send(route('preview'), large, lodge.owner)
  assert.equal(largePreview.status, 200, largePreview.text)
  const started = await lodge.send(route('commit'), { ...large, fingerprint: largePreview.value.plan.fingerprint }, lodge.owner)
  assert.equal(started.status, 200, started.text)
  let pending = started.value.job
  assert.equal(pending.state, 'applying')
  assert.ok(pending.checkpoint > 0 && pending.checkpoint < pending.total)
  await lodge.restart()
  for (let i = 0; pending.state === 'applying' && i < 10; i++) {
    const resumed = await lodge.send(route('resume'), { id: pending.id }, lodge.owner)
    assert.equal(resumed.status, 200, resumed.text)
    assert.ok(resumed.value.job.checkpoint > pending.checkpoint)
    pending = resumed.value.job
  }
  assert.equal(pending.state, 'completed')
  const resumedApps = (await lodge.state()).applications
  assert.equal(resumedApps.length, 205)
  assert.equal(new Set(resumedApps.map(app => app.candidate)).size, 1)
  assert.ok(resumedApps.every(app => app.status === 'imported'))
  assert.deepEqual(await snapshot(other), otherBefore)
})
