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

test('MIG-001 Greenhouse S3 snapshot imports linked recruiting history once, within one company', async () => {
  const entries = (await folderEntries('fixtures/greenhouse-bic-s3')).map(entry => ({ ...entry, name: 'snapshot/2025-12-07/' + entry.name }))
  const pkg = files => ({ source: 'greenhouse', filename: 'greenhouse-s3.zip', base64: zip(files).toString('base64') })
  const upload = pkg(entries)
  const h = await harness()
  try {
    await h.command('business', BUSINESS)
    const admin = await h.member('hiring-admin@example.test', ['admin'])
    const moveIn = (op, data, cookie = h.owner) => h.send('/api/lodge/import/' + op, data, cookie)
    const count = async () => (await h.db.prepare("SELECT (SELECT COUNT(*) FROM l_records WHERE kind <> 'audit') + (SELECT COUNT(*) FROM ik_jobs) AS n").first()).n
    const before = await count()

    assert.equal((await moveIn('preview', upload, admin)).status, 403)
    const mixed = pkg(entries.map(entry => entry.name.endsWith('/candidate_phone_numbers.csv')
      ? { ...entry, bytes: Buffer.from(entry.bytes.toString().replace('80427', '90427')) } : entry))
    const mixedPreview = await moveIn('preview', mixed)
    assert.equal(mixedPreview.status, 400)
    assert.match(mixedPreview.text, /different organization_id/)
    const damagedManifest = pkg(entries.map(entry => entry.name.endsWith('/organizations.csv')
      ? { ...entry, bytes: Buffer.concat([entry.bytes, Buffer.from('90427\n')]) } : entry))
    const damagedPreview = await moveIn('preview', damagedManifest)
    assert.equal(damagedPreview.status, 400)
    assert.match(damagedPreview.text, /organizations.csv has unreadable rows/)
    assert.equal(await count(), before)

    const preview = await moveIn('preview', upload)
    assert.equal(preview.status, 200, preview.text)
    assert.equal(await count(), before, 'preview writes nothing')
    const { plan, report } = preview.value
    assert.equal(plan.counts.effects, 30)
    const reasons = report.quarantined.map(q => q.reason).join('\n')
    for (const reason of [/Row has 2 fields/, /Duplicate row/, /Conflicting rows/, /outside the accepted candidates/, /no link to an accepted job/, /Invalid email address/, /Prospect record/]) assert.match(reasons, reason)
    assert.ok(report.notes.some(note => note.includes('Invalid updated_at')))
    assert.ok(report.notes.some(note => note.includes('No source date for the retention deadline')))
    assert.ok(report.notes.some(note => note.includes('1 additional contact rows skipped')))
    assert.ok(report.notes.some(note => note.includes('linked only to confidential jobs')))
    assert.ok(report.omitted.some(item => item.file.endsWith('/application_stages.csv')))
    const coverage = table => report.csvCoverage.find(item => item.file.endsWith('/' + table + '.csv'))
    assert.deepEqual(coverage('jobs').unmapped.find(field => field.column === 'notes'), { column: 'notes', populated: 1 })
    assert.deepEqual([coverage('candidates').rows, coverage('candidates').unreadable, coverage('candidates').originalRetained], [17, 1, false])
    assert.equal(coverage('candidate_email_addresses').rows, 5)
    assert.ok(!JSON.stringify(report).includes('Original job notes'), 'coverage shows field counts without source values')

    const altered = pkg(entries.map(entry => entry.name.endsWith('/application_stages.csv') ? { ...entry, bytes: Buffer.concat([entry.bytes, Buffer.from('\n')]) } : entry))
    assert.equal((await moveIn('commit', { ...altered, fingerprint: plan.fingerprint })).status, 409, 'even an omitted file is bound to the preview')
    assert.equal(await count(), before)
    const committed = await moveIn('commit', { ...upload, fingerprint: plan.fingerprint })
    assert.equal(committed.status, 200, committed.text)
    assert.equal(committed.value.job.state, 'completed', committed.text)
    const batch = committed.value.job.id

    const s = await h.state()
    const person = s.candidates.find(c => c.name === 'Inés Muñoz')
    const job = s.vacancies.find(v => v.title === 'Project Engineer, Rail & Transit')
    const other = s.vacancies.find(v => v.title === 'Responsable qualité "QSE"')
    assert.equal(s.candidates.length, 14)
    assert.equal(s.applications.length, 13)
    assert.equal(s.vacancies.length, 3)
    assert.equal(s.members.length, 2, 'the source never grants access')
    assert.equal(person.imported.sourceId, '9021000000000001', '64-bit source IDs are preserved as text')
    assert.deepEqual([person.headline, person.email, person.phone, person.retainUntil, person.consent.talentPool],
      ['Bridge Engineer · Atelier "Nord", Inc.', 'ines.munoz@example.test', '+1 514 555 0183', '2026-10-14', false])
    assert.equal(s.candidates.find(c => c.name === '李 美玲').email, '')
    assert.equal(s.candidates.find(c => c.name === 'Sam').createdAt, '')
    assert.equal(s.candidates.find(c => c.name === 'Kofi Mensah').private, true, 'a confidential-only candidate stays private during partial apply or undo')
    assert.equal(job.status, 'imported')
    assert.deepEqual(job.stages.map(stage => stage.name), ['Application Review', 'Onsite, "Panel"'])
    const apps = s.applications.filter(application => application.candidate === person.id)
    assert.deepEqual(apps.map(app => app.vacancy).sort(), [job.id, other.id].sort(), 'one candidate has two applications')
    const application = apps.find(app => app.vacancy === job.id)
    assert.deepEqual([application.status, application.sourceStage, application.outcome, application.source, application.submittedAt],
      ['imported', 'Onsite, "Panel"', 'open-in-source', 'Referral, Montréal', '2025-10-02T14:35:19.125Z'])
    const outreach = await h.send('/api/lodge/command/message', {
      application: application.id, purpose: 'other', subject: 'Checking in', body: 'Do you have time to talk?',
    }, h.owner)
    assert.equal(outreach.status, 409)
    assert.match(outreach.text, /does not grant a basis to contact/)
    assert.deepEqual((await h.state()).messages, [])
    const rejected = s.applications.find(app => app.outcome === 'disqualified')
    assert.deepEqual([rejected.sourceStatus, rejected.disqualificationReason, rejected.disqualifiedAt],
      ['rejected', 'Withdrew, another offer', '2025-10-29T17:22:40.000Z'])
    assert.equal(s.applications.find(app => app.outcome === 'hired').status, 'imported')
    assert.equal(s.importJobs.find(j => j.id === batch).source, 'greenhouse')
    const scoped = await h.state(admin)
    assert.ok(!scoped.candidates.some(c => c.name === 'Kofi Mensah' || c.name === 'Renée O’Connor'))
    assert.ok(!scoped.vacancies.some(v => v.title === 'Head of Acquisitions'))
    assert.ok(!scoped.applications.some(app => app.sourceStatus === 'hired'))
    assert.deepEqual(scoped.importJobs, [])
    assert.equal((await h.send('/api/lodge/command/cutover-preview', { importedJob: job.id }, h.owner)).status, 409)
    const downloaded = await h.send('/api/lodge/download/candidate/' + person.id, undefined, h.owner)
    assert.equal(downloaded.status, 200, downloaded.text)
    assert.equal(downloaded.value.candidate.imported.sourceId, '9021000000000001')
    assert.deepEqual(downloaded.value.application.map(a => a.sourceStage).sort(), ['Onsite, "Panel"', 'Revisión técnica'])
    const confidentialJob = s.vacancies.find(v => v.title === 'Head of Acquisitions')
    for (const path of ['vacancy/' + confidentialJob.id, 'candidate/' + s.candidates.find(c => c.name === 'Kofi Mensah').id]) {
      assert.equal((await h.send('/api/lodge/download/' + path, undefined, admin)).status, 404)
    }

    const imported = await count()
    const secondPreview = await moveIn('preview', upload)
    assert.equal(secondPreview.value.plan.fingerprint, plan.fingerprint)
    const repeated = await moveIn('commit', { ...upload, fingerprint: secondPreview.value.plan.fingerprint })
    assert.equal(repeated.value.job.id, batch)
    assert.equal(await count(), imported, 'repeat import creates no records or journal batch')
    await h.command('business', { ...BUSINESS, retentionDays: 180 })
    assert.equal((await moveIn('commit', { ...upload, fingerprint: plan.fingerprint })).status, 409, 'retention changes invalidate a stale preview')
    const afterPolicyChange = await moveIn('preview', upload)
    assert.ok(afterPolicyChange.value.report.notes.some(note => note.includes('This ZIP already has a batch')))
    const afterPolicyRepeat = await moveIn('commit', { ...upload, fingerprint: afterPolicyChange.value.plan.fingerprint })
    assert.equal(afterPolicyRepeat.status, 200, afterPolicyRepeat.text)
    assert.equal(afterPolicyRepeat.value.job.id, batch)
    assert.equal(await count(), imported)
    assert.equal((await h.state()).candidates.find(c => c.id === person.id).retainUntil, person.retainUntil)
    const details = await moveIn('status', { id: batch })
    assert.equal(details.status, 200, details.text)
    assert.equal(details.value.originals.find(o => o.name.endsWith('/candidates.csv')).status, 'unavailable')
    assert.equal(details.value.originals.find(o => o.name.endsWith('/jobs.csv')).status, 'retained')
    assert.ok(!details.value.originals.some(o => o.name.endsWith('/application_stages.csv')))

    const otherBusiness = await harness({ bindings: { OWNER_EMAIL: 'owner@other-company.example.test' } })
    try {
      await otherBusiness.command('business', { ...BUSINESS, name: 'Other Company' })
      const there = (op, data, cookie = otherBusiness.owner) => otherBusiness.send('/api/lodge/import/' + op, data, cookie)
      assert.equal((await there('status', { id: batch })).status, 409)
      assert.equal((await there('preview', upload, h.owner)).status, 401)
      assert.equal((await there('commit', { ...upload, fingerprint: plan.fingerprint })).status, 409)
      assert.deepEqual((await otherBusiness.state()).candidates, [])
      const ownUpload = pkg(entries.map(entry => ({ ...entry, bytes: Buffer.from(entry.bytes.toString()
        .replaceAll('80427', '90427').replace('Cedar & Vale Engineering', 'Other Company').replaceAll('"Inés","Muñoz"', '"Isabel","Díaz"').replaceAll('@example.test', '@other-company.example.test')) })))
      const ownPreview = await there('preview', ownUpload)
      assert.equal(ownPreview.status, 200, ownPreview.text)
      const ownCommit = await there('commit', { ...ownUpload, fingerprint: ownPreview.value.plan.fingerprint })
      assert.equal(ownCommit.status, 200, ownCommit.text)
      const own = (await otherBusiness.state()).candidates
      assert.ok(own.some(c => c.name === 'Isabel Díaz' && c.imported.sourceId === person.imported.sourceId && c.id !== person.id))
      assert.ok(!own.some(c => c.name === person.name || c.email === person.email))
      assert.ok(!(await h.state()).candidates.some(c => c.name === 'Isabel Díaz'))
    } finally { await otherBusiness.close() }

    await h.command('correct-candidate', { id: person.id, name: person.name, email: 'ines.corrected@example.test', reason: 'Corrected contact address' })
    const undone = await moveIn('undo', { id: batch })
    assert.equal(undone.status, 200, undone.text)
    assert.equal(undone.value.job.state, 'undone', undone.text)
    assert.deepEqual((await h.state()).candidates.map(c => [c.id, c.email]), [[person.id, 'ines.corrected@example.test']])
    assert.deepEqual((await h.state()).vacancies, [])
    assert.deepEqual((await h.state()).applications, [])
    const afterUndoRepeat = await moveIn('commit', { ...upload, fingerprint: afterPolicyChange.value.plan.fingerprint })
    assert.equal(afterUndoRepeat.status, 200, afterUndoRepeat.text)
    assert.equal(afterUndoRepeat.value.job.state, 'undone')
  } finally { await h.close() }
})
