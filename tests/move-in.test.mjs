// LDG-014: the Workable full-export move-in kit on Base import-kit's D1 journal,
// driven through Lodge's import routes with the documented-shape fixture.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { BUSINESS, harness } from './harness.mjs'
import { folderEntries, zip } from './zip.mjs'
import { recordSnapshot, transactions } from './record-transactions.mjs'

const FIXTURE = 'fixtures/workable-full-export'

test('LDG-014 Workable package: preview writes nothing, commit is exact and repeatable, undo keeps what people changed', async () => {
  const h = await harness()
  try {
    const { command: cmd, send, state, owner } = h
    await cmd('business', BUSINESS)
    const native = (await cmd('candidate', { name: 'Native applicant', source: 'Direct', consentBasis: 'manual' })).candidate
    const nativeDocs = []
    async function addNativeDocument(label) {
      const bytes = 'Native original bytes ' + label
      const doc = await cmd('document', { candidate: native.id, name: label + '.txt', mediaType: 'text/plain', base64: Buffer.from(bytes).toString('base64') })
      const stored = await h.db.prepare("SELECT revision,value FROM l_records WHERE kind='blob' AND id=?").bind(doc.id).first()
      nativeDocs.push({ doc, stored, bytes })
    }
    await addNativeDocument('before import')
    const pkg = { filename: 'workable-export.zip', base64: zip(await folderEntries(FIXTURE)).toString('base64') }
    const count = async () => (await h.db.prepare("SELECT (SELECT COUNT(*) FROM l_records WHERE kind <> 'audit') + (SELECT COUNT(*) FROM ik_jobs) AS n").first()).n

    const before = await count()
    const preview = await send('/api/lodge/import/preview', pkg, owner)
    assert.equal(preview.status, 200, JSON.stringify(preview.value))
    assert.equal(await count(), before, 'preview writes nothing')
    const { report, plan } = preview.value
    const reasons = report.quarantined.map(q => `${q.file}:${q.line ?? ''}:${q.reason}`).join('\n')
    assert.match(reasons, /candidates\.csv:9:Row has 6 fields; the header has 26/, 'a short row is set aside, not padded (line 9: the cover letter above spans two lines)')
    assert.match(reasons, /Candidate 5004 has an email Lodge cannot read/)
    assert.match(reasons, /comment refers to candidate 7777/)
    assert.deepEqual(report.orphanedAttachments, ['7002/9999-unknown/stray.txt'])
    assert.ok(report.missingAttachments.some(m => m.candidate === '5005' && m.file === 'missing.pdf'))
    assert.deepEqual(report.omitted.map(o => o.file).sort(), ['Read Me.txt', 'email_templates.csv'])
    assert.equal(plan.counts.rejected, 2, 'rejected entries are kept in the reviewed plan')

    assert.equal((await send('/api/lodge/import/commit', { ...pkg, fingerprint: 'not-the-preview' }, owner)).status, 409)
    const committed = await send('/api/lodge/import/commit', { ...pkg, fingerprint: plan.fingerprint }, owner)
    assert.equal(committed.status, 200, JSON.stringify(committed.value))
    // OPS-001: the import is in the complete audit.
    assert.equal((await send('/api/lodge/audit?action=import-commit', undefined, owner)).value.total, 1)
    const job = committed.value.job
    assert.equal(job.state, 'completed')

    let s = await state()
    assert.deepEqual(s.vacancies.map(v => [v.title, v.status]).sort(), [['Estimator', 'imported'], ['Site supervisor', 'imported']])
    const lee = s.candidates.find(c => c.name === 'Lee Moreno')
    assert.equal(s.applications.filter(a => a.candidate === lee.id).length, 2, 'one person, two applications')
    assert.ok(!s.candidates.some(c => c.name === 'Robin Hale'))
    const dana = s.candidates.find(c => c.name === 'Dana Whitfield')
    assert.deepEqual([dana.consent.talentPool, dana.consent.sourceTalentPool], [false, true], 'a talent-pool flag is not permission to contact')
    const resume = s.documents.find(d => d.name === 'dana-resume.txt')
    assert.equal((await send('/api/lodge/download/document/' + resume.id, undefined, owner)).text, await readFile(`${FIXTURE}/7001/5001-dana-whitfield/dana-resume.txt`, 'utf8'))
    assert.ok(s.applications.find(a => a.candidate === dana.id).status === 'imported')
    assert.equal(s.importedHistory.notes[0].body, 'Strong references from two GCs.')
    assert.equal(s.members.length, 1, 'Workable team members get no Lodge access')
    assert.equal(s.importedHistory.members.length, 2)
    assert.equal((await send('/api/lodge/command/move', { application: s.applications.find(a => a.candidate === dana.id).id, to: 'rejected', closeReason: 'skills', reason: 'x' }, owner)).status, 409, 'imported applications are history')

    await addNativeDocument('after import')

    // The same package again: the same batch, no duplicates.
    const records = await count()
    const again = await send('/api/lodge/import/commit', { ...pkg, fingerprint: plan.fingerprint }, owner)
    assert.equal(again.value.job.id, job.id)
    assert.equal(await count(), records)

    const status = (await send('/api/lodge/import/status', { id: job.id }, owner)).value
    const byName = rows => [...rows].sort((a, b) => a.name.localeCompare(b.name))
    const artifacts = status.originals.filter(o => o.kind === 'artifact').map(({ name, sha256, size }) => ({ name, sha256, size }))
    assert.deepEqual(byName(artifacts), byName(plan.artifacts), 'every reviewed original artifact is retained with its exact metadata')
    assert.ok(status.originals.every(o => o.status === 'retained'), 'every original file is kept unchanged')

    // A person corrects one imported candidate and links another to a native vacancy.
    await cmd('correct-candidate', { id: dana.id, name: 'Dana Whitfield', email: 'dana.w@example.test', reason: 'Updated email' })
    const v = await cmd('vacancy', { title: 'Foreman', location: 'Brooklyn', headcount: 1, compensation: { currency: 'USD', min: 1, max: 2, period: 'year' } })
    await cmd('rubric', { id: v.id, criteria: [{ name: 'Crew', description: 'Led a crew' }] })
    await cmd('interview-plan', { id: v.id, plan: [{ name: 'Talk', stageName: 'Interview' }] })
    const request = await cmd('request-vacancy-approval', { id: v.id, approver: s.members[0].email })
    await cmd('decide-approval', { id: request.id, decision: 'approved', reason: 'ok', version: request.version })
    await cmd('publish', { id: v.id })
    await cmd('apply', { candidate: lee.id, vacancy: v.id, source: 'Imported talent' })

    const erase = await send('/api/lodge/delete-candidate', { candidate: dana.id, confirm: 'Dana Whitfield', reason: 'Erasure request' }, owner)
    assert.equal(erase.status, 409, 'imported originals still hold her data, so deletion is refused rather than partial')
    // Native guards compare exact stored JSON, including extra fields and formatting.
    const tx = await transactions(h)
    try {
      const [nativeDoc] = nativeDocs
      const row = await tx.lodgeTargets.read(h.db, 'lodge', 'document', nativeDoc.doc.id)
      const guard = tx.lodgeTargets.matches(row, 'lodge', 'document', nativeDoc.doc.id)
      assert.equal((await h.db.prepare('SELECT ' + guard.sql + ' AS matches').bind(...guard.params).first()).matches, 1)
      const changed = JSON.stringify({ ...JSON.parse(nativeDoc.stored.value), hiddenEdit: 'must invalidate snapshot' }, null, 2)
      await h.db.prepare("UPDATE l_records SET value=? WHERE kind='blob' AND id=?").bind(changed, nativeDoc.doc.id).run()
      const beforeConflict = await recordSnapshot(h)
      await assert.rejects(() => h.db.batch([
        h.db.prepare("DELETE FROM l_records WHERE kind='candidate' AND id=?").bind(lee.id),
        h.db.prepare('INSERT INTO l_guard SELECT CASE WHEN ' + guard.sql + ' THEN 1 ELSE 0 END').bind(...guard.params),
      ]), /CHECK constraint/)
      assert.deepEqual(await recordSnapshot(h), beforeConflict, 'same-revision hidden blob edit rolls back destructive native work')
      await h.db.prepare("UPDATE l_records SET value=? WHERE kind='blob' AND id=?").bind(nativeDoc.stored.value, nativeDoc.doc.id).run()
    } finally { await tx.close() }
    const undo = await send('/api/lodge/import/undo', { id: job.id }, owner)
    assert.equal(undo.status, 200, JSON.stringify(undo.value))
    const report2 = (await send('/api/lodge/import/status', { id: job.id }, owner)).value.undo
    assert.ok(report2.dispositions.some(d => d.targetId === dana.id && d.disposition === 'retained' && d.reason === 'edited'))
    assert.ok(report2.dispositions.some(d => d.targetId === lee.id && d.disposition === 'retained' && d.reason === 'dependency'))
    s = await state()
    assert.deepEqual(s.candidates.map(c => c.name).sort(), ['Dana Whitfield', 'Lee Moreno', 'Native applicant'], 'only what people changed or rely on stays')
    for (const { doc, stored, bytes } of nativeDocs) {
      assert.deepEqual(await h.db.prepare("SELECT revision,value FROM l_records WHERE kind='blob' AND id=?").bind(doc.id).first(), stored, 'native blob representation stays byte-exact')
      const download = await send('/api/lodge/download/document/' + doc.id, undefined, owner)
      assert.equal(download.status, 200); assert.equal(download.text, bytes)
    }
    assert.ok(!s.vacancies.some(x => x.imported), 'unchanged imported vacancies are removed')
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM l_records WHERE kind='blob' AND id LIKE 'workable:%'").first()).n, 0, 'unchanged document bytes are removed with their records')
  } finally { await h.close() }
})

// Legacy links are independent of account-backed source migration acceptance.
test('MIG-009 old source links resolve only to currently public mapped jobs and posts', async t => {
  const { checkLegacyLinks } = await import('./legacy-driver.mjs')
  await checkLegacyLinks(t)
})

test('MIG-008 mapped, previewed and approved cutover of open imported applications into live jobs, with contact gate and undo', async () => {
  const { checkCutover } = await import('./cutover-driver.mjs')
  await checkCutover()
})

test('MIG-001 Harvest v3 ZIP reconciles source rows, scoped history, original files and replay', async t => {
  const { greenhousePackage, importGreenhouse, compareGreenhouse } = await import('./greenhouse-driver.mjs')
  const { pkg, rows } = await greenhousePackage()
  const h = await harness()
  try {
    await h.command('business', BUSINESS)
    const reviewer = await h.member('staff-04@example.com', ['interviewer'])
    const saved = async () => {
      const tables = ['l_records', 'ik_jobs', 'oa_operators', 'oa_sessions', 'rer_mail_development_outbox']
      return Promise.all(tables.map(table => h.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().then(x => x.results)))
    }
    const before = await saved()
    const send = (path, body) => h.send(path, body, h.owner)
    assert.equal((await h.send('/api/lodge/import/preview', pkg, reviewer)).status, 403)
    assert.equal((await h.send('/api/lodge/import/preview', pkg)).status, 401)
    const result = await importGreenhouse(send, pkg, async preview => {
      assert.deepEqual(await saved(), before, 'preview writes nothing')
      assert.deepEqual(preview.report.areas.candidates, { input: 161, carried: 160, notCarried: 1 })
      assert.deepEqual(preview.report.areas.applications, { input: 179, carried: 178, notCarried: 1 })
      assert.deepEqual(preview.report.areas.attachments, { input: 4, carried: 2, notCarried: 2 })
      assert.equal(preview.report.areas['orphan-attachment-files'].notCarried, 1)
      assert.equal(preview.report.areas['interview-media'].notCarried, 1)
      assert.equal((await send('/api/lodge/import/commit', { ...pkg, fingerprint: 'different' })).status, 409)
      assert.ok(preview.plan.diagnostics.some(d => d.code === 'DOWNLOAD_URL_OMITTED' && d.sourceId === '500001'))
    })
    t.diagnostic(JSON.stringify(result.timeline))
    const { workspace } = await compareGreenhouse(send, rows, result.preview.report)
    assert.equal(workspace.members.length, 2, 'Greenhouse users do not become active Lodge accounts')
    const existingReviewer = workspace.members.find(m => m.email === 'staff-04@example.com')
    assert.deepEqual([existingReviewer.active, existingReviewer.roles], [true, ['interviewer']], 'an existing account retains its status and roles')
    assert.deepEqual((await saved()).slice(2), before.slice(2), 'no account, session or mail change')
    assert.equal((await h.send('/api/lodge/import/greenhouse', undefined, reviewer)).status, 403)
    assert.equal((await h.send('/api/lodge/download/document/greenhouse:attachment:500001', undefined, reviewer)).status, 404)
    const customer = await h.send('/jobs')
    assert.equal(customer.status, 200)
    assert.doesNotMatch(customer.text, /Dispatcher|Operations Director|Anouk|greenhouse:/)
    const done = await saved()
    const again = await importGreenhouse(send, pkg)
    assert.equal(again.job.id, result.job.id)
    assert.equal(again.job.fence, result.job.fence)
    assert.deepEqual(await saved(), done, 'replaying changes no records, audit, job or mail')
    const undo = await send('/api/lodge/import/undo', { id: again.job.id })
    assert.equal(undo.status, 200, undo.value.error)
    let reversing = undo.value.job
    while (reversing.state === 'undoing') {
      const next = await send('/api/lodge/import/resume', { id: reversing.id })
      assert.equal(next.status, 200, next.value.error)
      assert.ok(next.value.job.fence > reversing.fence)
      reversing = next.value.job
    }
    assert.equal(reversing.state, 'undone')
    assert.equal((await send('/api/lodge/import/greenhouse')).value.total, 0)
  } finally {
    await h.close()
  }
})

test('MIG-001 Harvest preview accounts for ambiguous and unusable rows and can undo unchanged history', async () => {
  const h = await harness()
  try {
    await h.command('business', BUSINESS)
    const entries = tables => Object.entries(tables).map(([kind, data]) => ({ name: kind + '.json', bytes: Buffer.from(JSON.stringify(data)) }))
    const source = { source: 'greenhouse', filename: 'conflicting-pages.zip' }
    const upload = tables => ({ ...source, base64: zip(entries(tables)).toString('base64') })
    const tables = {
      jobs: [{ id: 1, name: 'Open job', status: 'open' }],
      candidates: [{ id: 4, first_name: 'Aloïs' }, { id: 4, first_name: 'Alice' }, { id: 5, first_name: 'Jocelyn' }],
      applications: [{ id: 6, candidate_id: 4, job_id: 1 }, { id: 6, candidate_id: 4, job_id: 1 }, { id: 7, candidate_id: 5, job_id: 1 }],
    }
    const { applications, ...incomplete } = tables
    const send = (action, data) => h.send('/api/lodge/import/' + action, data, h.owner)
    assert.match((await send('preview', upload(incomplete))).value.error, /Include applications\.json/)
    assert.match((await send('preview', upload({ ...tables, applications: { data: applications } }))).value.error, /must contain a Harvest response array/)
    const pkg = upload(tables)
    const preview = await send('preview', pkg)
    assert.equal(preview.status, 200, JSON.stringify(preview.value))
    assert.deepEqual(preview.value.report.areas.candidates, { input: 3, carried: 1, notCarried: 2 })
    assert.deepEqual(preview.value.report.areas.applications, { input: 3, carried: 1, notCarried: 2 })
    assert.deepEqual(preview.value.report.notCarried.map(r => r.sourceId), ['4', '4', '6', '6'])
    assert.match(preview.value.report.notCarried[0].reason, /Conflicting rows/)
    const commit = await send('commit', { ...pkg, fingerprint: preview.value.plan.fingerprint })
    assert.equal(commit.status, 200, JSON.stringify(commit.value))
    assert.equal(commit.value.job.state, 'completed')
    const status = await send('status', { id: commit.value.job.id })
    assert.ok(status.value.originals.every(o => o.status === 'retained'))
    const undo = await send('undo', { id: commit.value.job.id })
    assert.equal(undo.status, 200, JSON.stringify(undo.value))
    assert.equal(undo.value.job.state, 'undone')
    assert.equal((await h.send('/api/lodge/import/greenhouse', undefined, h.owner)).value.total, 0)
    assert.equal((await h.state()).applications.length, 0)
  } finally {
    await h.close()
  }
})

test('MIG-001 Harvest source fidelity at the import door', async t => {
  const h = await harness()
  try {
    await h.command('business', BUSINESS)
    const candidate = { id: 11, first_name: 'Orla', created_at: '2025-01-01T00:00:00Z' }
    const core = { jobs: [], candidates: [candidate], applications: [] }
    const pack = (tables, files = []) => ({
      source: 'greenhouse', filename: 'snapshot.zip',
      base64: zip([...Object.entries(tables).map(([kind, rows]) => ({
        name: kind + '.json', bytes: Buffer.from(typeof rows === 'string' ? rows : JSON.stringify(rows)),
      })), ...files]).toString('base64'),
    })
    const post = (op, body) => h.send('/api/lodge/import/' + op, body, h.owner)
    await t.test('reads endpoint filenames as spelled in the Harvest API', async () => {
      const stages = [{ id: 1, job_id: 5, name: 'Screen', active: true, sort_order: 0 }]
      const tables = { ...core, jobs: [{ id: 5, name: 'Clerk' }], job_interview_stages: stages }
      const pkg = pack(tables)
      const preview = await post('preview', pkg)
      assert.equal(preview.status, 200, preview.value.error)
      assert.equal(preview.value.report.areas['job-interview-stages'].carried, 1)
      const commit = await post('commit', { ...pkg, fingerprint: preview.value.plan.fingerprint })
      assert.equal(commit.value.job?.state, 'completed', commit.value.error)
      assert.equal((await h.state()).vacancies.find(v => v.id === 'greenhouse:job:5').stages[0].name, 'Screen')
      assert.equal((await post('preview', pack({ ...tables, 'job-interview-stages': stages }))).status, 400)
    })
    await t.test('withholds temporary interview-media URLs even for a rejected endpoint', async () => {
      const pkg = pack({ ...core, candidates: [], 'interview-media': [{ id: 52, video_url: 'https://example.test/media/video', transcript_url: 'https://example.test/media/transcript' }] })
      const preview = await post('preview', pkg)
      assert.equal(preview.status, 200)
      const commit = await post('commit', { ...pkg, fingerprint: preview.value.plan.fingerprint })
      const status = await post('status', { id: commit.value.job.id })
      assert.equal(status.value.originals.find(o => o.name === 'interview-media.json').status, 'unavailable')
      const { plan_json } = await h.db.prepare('SELECT plan_json FROM ik_jobs WHERE id=?').bind(commit.value.job.id).first()
      assert.equal(plan_json.includes('example.test/media/'), false)
      assert.deepEqual(preview.value.plan.diagnostics.filter(d => d.code === 'DOWNLOAD_URL_OMITTED').map(d => d.field).sort(), ['/transcript_url', '/video_url'])
    })
    await t.test('keeps a jobless prospect’s attachment under its actual candidate', async () => {
      const apps = [{ id: 21, candidate_id: 11, prospect: true, job_id: null }]
      const attachments = [{ id: 31, candidate_id: null, application_id: 21, filename: 'CV.txt', type: 'resume' }]
      const pkg = pack({ ...core, applications: apps, attachments }, [{ name: 'attachments/31', bytes: Buffer.from('Prospect CV') }])
      const preview = await post('preview', pkg)
      assert.deepEqual(preview.value.report.areas.attachments, { input: 1, carried: 1, notCarried: 0 })
      const commit = await post('commit', { ...pkg, fingerprint: preview.value.plan.fingerprint })
      assert.equal(commit.value.job?.state, 'completed', commit.value.error)
      const doc = (await h.state()).documents.find(d => d.id === 'greenhouse:attachment:31')
      assert.equal(doc.candidate, 'greenhouse:candidate:11')
      assert.equal(doc.application, null)
      assert.equal((await h.send('/api/lodge/download/document/' + doc.id, undefined, h.owner)).text, 'Prospect CV')
    })
    await t.test('does not link a note to another candidate’s application', async () => {
      const tables = {
        jobs: [{ id: 101, name: 'Engineer' }], candidates: [{ id: 111 }, { id: 112 }],
        applications: [{ id: 121, job_id: 101, candidate_id: 111 }],
        notes: [{ id: 131, candidate_id: 112, application_id: 121, body: 'Confidential history' }],
      }
      const pkg = pack(tables)
      const preview = await post('preview', pkg)
      assert.ok(preview.value.plan.diagnostics.some(d => d.kind === 'notes' && d.sourceId === '131' && d.field === '/application_id'))
      const commit = await post('commit', { ...pkg, fingerprint: preview.value.plan.fingerprint })
      assert.equal(commit.value.job?.state, 'completed', commit.value.error)
      const archive = await h.send('/api/lodge/import/greenhouse?kind=notes&id=131', undefined, h.owner)
      const [note] = archive.value.rows
      assert.deepEqual(note.data, tables.notes[0])
      assert.deepEqual([note.candidate, note.application, note.vacancy], [null, null, null])
    })
    await t.test('refuses a damaged ZIP entry before it can be fingerprinted as an original', async () => {
      const pkg = pack(core)
      const bytes = Buffer.from(pkg.base64, 'base64')
      const pos = bytes.indexOf('Orla')
      assert.ok(pos >= 0)
      bytes[pos] = 'A'.charCodeAt(0)
      const r = await post('preview', { ...pkg, base64: bytes.toString('base64') })
      assert.equal(r.status, 400)
      assert.match(r.value.error, /candidates\.json/)
    })
    await t.test('binds the reviewed fingerprint to bytes of a set-aside attachment', async () => {
      const rows = { ...core, attachments: [{ id: 41, candidate_id: 999, filename: 'CV.txt' }] }
      const file = bytes => pack(rows, [{ name: 'attachments/41', bytes: Buffer.from(bytes) }])
      const preview = await post('preview', file('First'))
      assert.equal(preview.status, 200)
      const changed = await post('commit', { ...file('Other'), fingerprint: preview.value.plan.fingerprint })
      assert.equal(changed.status, 409)
    })
    await t.test('reports an offer amount that JSON numbers would round', async () => {
      const exact = '123456789012345.68'
      const pkg = pack({ ...core, candidates: [], offers: '[{"id":44,"custom_fields":{"pay":{"type":"currency","value":{"unit":"USD","value":' + exact + '}}}}]' })
      const preview = await post('preview', pkg)
      assert.equal(preview.status, 200, preview.value.error)
      assert.deepEqual(preview.value.report.areas.offers, { input: 1, carried: 0, notCarried: 1 })
      assert.equal(preview.value.report.notCarried[0].file, 'offers.json')
      assert.equal(preview.value.report.notCarried[0].row, 1)
      assert.match(preview.value.report.notCarried[0].reason, /precision|exact/)
      const sameId = '[{"id":45,"amount":1.00},{"id":45,"amount":' + exact + '}]'
      const ambiguous = await post('preview', pack({ ...core, offers: sameId }))
      assert.deepEqual(ambiguous.value.report.areas.offers, { input: 2, carried: 0, notCarried: 2 })
      const badId = await post('preview', pack({ ...core, offers: '[{"id":45.0000000000000000001}]' }))
      assert.equal(badId.value.report.notCarried[0].sourceId, null)
    })
  } finally { await h.close() }
})
