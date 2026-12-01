import { authorizationReview, authorizationPath } from './background-authorization-flow.mjs'
import { structuredListings } from './office-job-posting-flow.mjs'
import { form as formFields, seedTakeHome, file as assessmentFile, original as assessmentOriginal } from './take-home-flow.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { BUSINESS, harness } from './harness.mjs'
import { createPortability, readArchive, makePart } from '@runeditrun/rer/modules/portability'
import { ArchiveVerifier, ContentVerifier } from '@runeditrun/rer/modules/portability/format'
import policy from '../scripts/installer/portability-policy.mjs'
import { checkCliPolicy } from './portability-cli.mjs'

test('LDG-015 actual seed restore policy rejects broken records and lineage before publication', async () => {
 const src = await harness()
 let dst, sourceClosed = false
 try {
  await src.command('business', BUSINESS)
  const { candidate } = await src.command('candidate', { name: 'Archive candidate', email: 'archive@example.test', source: 'Direct', consentBasis: 'manual' })
  const listingOffice = await src.command('office', { name: 'Synthetic archive office' })
  let vacancy = await src.command('vacancy', { title: 'Archive role', officeId: listingOffice.id, location: 'New York', headcount: 1, compensation: { currency: 'USD', min: 100, max: 200, period: 'year' } })
  vacancy = await src.command('rubric', { id: vacancy.id, criteria: [{ name: 'Experience', description: 'Previous work example' }] })
  vacancy = await src.command('interview-plan', { id: vacancy.id, plan: [{ name: 'Review', stageName: 'Interview' }] })
  const approval = await src.command('request-vacancy-approval', { id: vacancy.id, approver: 'owner@example.test' })
  await src.command('decide-approval', { id: approval.id, decision: 'approved', version: approval.version, reason: 'Approved' })
  await src.command('publish', { id: vacancy.id })
  const application = await src.command('apply', { candidate: candidate.id, vacancy: vacancy.id, source: 'Archive test' })
  await src.command('interview', { application: application.id, planItem: vacancy.plan[0].id, participants: ['owner@example.test'], slots: ['2026-12-15T15:00:00Z'] })
  await src.command('note', { application: application.id, text: 'Archive interview evidence' })
  await src.command('scorecard', { application: application.id, ratings: {}, evidence: {} })
  await src.command('message', { application: application.id, purpose: 'other', subject: 'Archive message', body: 'Interview details' })
  await src.command('offer', { application: application.id, title: 'Archive role', salary: { currency: 'USD', amount: 150, period: 'year' }, startDate: '2026-12-20' })
  const publicVacancy = (await src.state()).vacancies.find(v => v.id === vacancy.id)
  const form = new FormData()
  for (const [key,value] of Object.entries({ name: 'Public archive applicant', email: 'public@example.test', consent: 'yes', noticeVersion: '1', accommodation: 'Accessible room', monitoring: 'Prefer not to say' })) form.append(key,value)
  assert.equal((await src.send('/jobs/' + publicVacancy.slug, form)).status, 200)
  const doc = await src.command('document', { candidate: candidate.id, name: 'resume.txt', kind: 'resume', mediaType: 'text/plain', base64: Buffer.from('ORIGINAL-ARCHIVE-DOCUMENT').toString('base64') })
  // CRM-005: both pending originals and accepted, subsequently merged people travel.
  const agency = await src.command('agency', { name: 'Archive Recruiting', email: 'archive-agency@example.test' })
  await src.command('agency-job', { agency: agency.id, vacancy: vacancy.id, feeTerms: 'USD 2,000 on start' })
  assert.equal((await src.send('/api/lodge/invite', { email: agency.email }, src.owner)).status, 200)
  const mailRows = await src.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence DESC').all()
  const mail = mailRows.results.map(r => JSON.parse(r.message)).find(m => m.to.includes(agency.email))
  const token = new URL(mail.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
  const agencyCookie = (await src.send('/auth/confirm', { token })).cookie
  const submission = { vacancy: vacancy.id, name: 'Agency archive applicant', email: 'agency-applicant@example.test', consentNote: 'Candidate agreed to this submission', confirmed: true, resume: { name: 'agency.txt', mediaType: 'text/plain', base64: Buffer.from('AGENCY-FROZEN-ORIGINAL').toString('base64') } }
  const pending = await src.command('agency-submit', submission, agencyCookie)
  const toAccept = await src.command('agency-submit', { ...submission, name: 'Accepted agency applicant', email: 'accepted-agency@example.test' }, agencyCookie)
  const accepted = await src.command('agency-review', { id: toAccept.id, outcome: 'Accepted-credited', reason: 'Consent and ownership reviewed' })
  const survivor = (await src.command('candidate', { name: 'Merged agency applicant', source: 'Direct', consentBasis: 'manual' })).candidate
  await src.command('review-duplicate', { keep: survivor.id, other: accepted.candidate, decision: 'merge', reason: 'Same person' })
  const pendingFile = (await src.state(agencyCookie)).agencyPortal.submissions.find(s => s.id === pending.id).files[0]
  await src.command('agency', { ...agency, active: false })
  const employee = await src.member('archive-employee@example.test', ['employee'], 'Archive Employee')
  const referral = await src.command('referral-submit', { vacancy: vacancy.id, name: 'Referral archive applicant', email: 'referral-archive@example.test', consentNote: 'Candidate agreed to sharing the resume', confirmed: true, resume: { name: 'referral.txt', mediaType: 'text/plain', base64: Buffer.from('REFERRAL-FROZEN-ORIGINAL').toString('base64') } }, employee)
  const referralFile = (await src.state(employee)).referrals.submissions.find(r => r.id === referral.id).files[0]

  const listingJob = await src.command('job-post', { vacancy: vacancy.id, title: 'Synthetic archive listing', description: 'Synthetic approved operations.', locations: [listingOffice.id], destinations: ['careers'] })
  const listingPost = listingJob.posts.at(-1)
  await src.command('post-status', { vacancy: vacancy.id, post: listingPost.id, status: 'live' })
  const listingSettings = (await src.state()).vacancies.find(v => v.id === vacancy.id).jobPostingSettings[0]
  const listingReview = await src.command('review-job-posting', { vacancy: vacancy.id, post: listingPost.id, source: listingSettings.source, reviewed: true, metadata: { employerName: BUSINESS.name, employerUrl: 'https://employer.example.test/', datePosted: '2026-01-01', validThrough: '2099-12-31', employmentType: 'full-time', addresses: [{ officeId: listingOffice.id, streetAddress: '100 Synthetic Street', addressLocality: 'New York', addressRegion: 'NY', postalCode: '10001', addressCountry: 'US' }] } })
  assert.equal(structuredListings((await src.send('/jobs/' + listingPost.slug)).text).length, 1)

  // Take-home versions, submissions, original bytes and unreleased grades round-trip together.
  const assessment = await seedTakeHome(src, 8)
  await src.command('take-home-assign', { application: assessment.app.id, version: 0, instructions: 'Synthetic archive instructions', timeZone: 'America/New_York', deadline: '2099-03-14T13:00:00.000Z', graders: assessment.graders, attachment: assessmentFile })
  assert.equal((await src.send(assessment.base, { version: 1, submissionId: 'synthetic-lodge-archive-submission', files: [assessmentFile] }, assessment.cookie)).status, 303)
  const assessmentView = (await src.state()).takeHomes
  const assessmentRecord = assessmentView.assignments.find(r => r.id === assessment.app.id)
  const assessmentSubmission = assessmentView.submissions.find(r => r.assessment === assessment.app.id)
  await src.command('take-home-grade', { application: assessment.app.id, version: 1, rubricVersion: assessment.app.rubricVersion, ratings: {}, evidence: {}, recommendation: 'yes', takeaways: 'Synthetic private archived judgment' }, assessment.ivy)
  const assessmentGrade = (await src.state(assessment.ivy)).takeHomes.grades[0]
  await src.command('background-authorization-review', authorizationReview(assessment.app))
  const authorizationAnswer = { version: 1, responseId: 'synthetic-lodge-archived-agreement', action: 'agreed', agreement: true }
  assert.equal((await src.send(authorizationPath(assessment.receipt), authorizationAnswer, assessment.cookie)).status, 303)
  const referenceApp = assessment.app.id, account = '/candidate/receipts/' + assessment.receipt.id + '/account/references'
  const question = 'Describe this person’s work on your team'
  await src.command('reference-questionnaire', { application: referenceApp, version: 0, questions: [question], roles: ['owner'] })
  await src.command('reference-request', { application: referenceApp, stage: assessment.app.stage })
  for (const name of ['Answered', 'Pending']) {
   assert.equal((await src.send(account, formFields({ name, email: name.toLowerCase() + '@example.test', relationship: 'Supervisor', consent: 'yes' }), assessment.cookie)).status, 303)
  }
  const referenceBefore = (await src.state()).references.requests.find(r => r.application === referenceApp)
  const [answeredReferee, pendingReferee] = referenceBefore.referees
  const answeredLink = await src.command('reference-link', { application: referenceApp, referee: answeredReferee.id })
  const pendingLink = await src.command('reference-link', { application: referenceApp, referee: pendingReferee.id })
  const answer = 'Synthetic archive reference evidence'
  const referenceForm = await src.send(answeredLink.path)
  assert.equal(referenceForm.status, 200)
  const questionId = /<textarea name="([^"]+)"/.exec(referenceForm.text)[1]
  assert.equal((await src.send(answeredLink.path, formFields({ [questionId]: answer, consent: 'yes' }))).status, 200)
  assert.equal((await src.send(pendingLink.path)).status, 200)
  const assessmentSurvivor = (await src.command('candidate', { name: 'Synthetic merged assessment applicant', email: assessment.person.email, source: 'Direct', consentBasis: 'manual' })).candidate
  await src.command('review-duplicate', { keep: assessmentSurvivor.id, other: assessment.person.id, decision: 'merge', reason: 'Synthetic same person' })
  const referenceResponse = (await src.state()).references.records.find(r => r.id === answeredReferee.id)
  const people=[]
  for (const name of ['Lineage A','Lineage B','Lineage C','Deleted person']) people.push((await src.command('candidate',{name,source:'Direct',consentBasis:'manual'})).candidate)
  const [a,b,c,deleted]=people
  await src.command('review-duplicate',{keep:b.id,other:c.id,decision:'merge',reason:'Same person'})
  await src.command('review-duplicate',{keep:a.id,other:b.id,decision:'merge',reason:'Same person'})
  assert.equal((await src.send('/api/lodge/delete-candidate',{candidate:deleted.id,confirm:deleted.name,reason:'Erase'},src.owner)).status,200)
  const appCredential = await src.send('/api/lodge/integrations', { name: 'Synthetic archive app', jobs: [vacancy.id], fields: ['identity'] }, src.owner)
  assert.equal(appCredential.status, 200, appCredential.text)
  const appToken = appCredential.value.token
  const appHash = createHash('sha256').update(appToken).digest('hex')
  // OPS-001: the complete audit round-trips through the archive unchanged, with no erased person's text in it.
  const audit = (await src.send('/api/lodge/audit', undefined, src.owner)).value
  assert.ok(audit.total > 20 && audit.events.some(e => e.action === 'candidate-deleted' && e.record === 'candidate:' + deleted.id) && !JSON.stringify(audit).includes('Deleted person'))
  const service = await createPortability({ db: src.db, policy })
  const exportId = await service.exports.create()
  while ((await service.exports.advance(exportId, { maxParts: 16 })).phase === 'building') {}
  const records = []
  for await (const record of readArchive(await service.exports.download(exportId))) records.push(record)
  const originalItems = records.filter(r => r.kind === 'part').flatMap(p => p.items)
  const archiveReference = originalItems.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'reference-request' && i.row.id === referenceApp)
  const archivedRequest = JSON.parse(archiveReference.row.value)
  assert.equal(archivedRequest.candidate, assessmentSurvivor.id)
  assert.deepEqual(archivedRequest.referees.map(r => r.invite), [{ expiresAt: answeredLink.expiresAt }, { expiresAt: pendingLink.expiresAt }])
  assert.equal(records[0].tables.some(t => t.name === 'l_app_credentials'), false)
  assert.equal(JSON.stringify(records).includes(appToken), false)
  assert.equal(JSON.stringify(records).includes(appHash), false)
  for (const item of originalItems.filter(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'receipt')) {
   const receipt = JSON.parse(item.row.value)
   assert.equal(receipt.recoveryHash, undefined, 'receipt recovery credentials never travel in an installation archive')
  }
  await service.exports.abort(exportId)
  // Stop the source before opening the destination: a single live Worker at a time.
  await src.close(); sourceClosed = true
  dst = await harness({ claim: false })
  const target = await createPortability({ db: dst.db, policy })
  const changePerson = (items,id,changes) => {
   const row=items.find(i=>i.kind==='row'&&i.table==='l_records'&&i.row.kind==='candidate'&&i.row.id===id).row
   row.value=JSON.stringify({...JSON.parse(row.value),...changes})
  }
  const agencyRow = (items, kind, id) => items.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === kind && i.row.id === id).row
  const changeAgency = (items, kind, id, changes) => {
   const row = agencyRow(items, kind, id)
   row.value = JSON.stringify({ ...JSON.parse(row.value), ...changes })
  }
  const removeAgency = (items, kind, id) => items.splice(items.findIndex(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === kind && i.row.id === id), 1)
  const mutations = [
   ['missing reference questionnaire', (_d,_b,items) => removeAgency(items, 'reference-questionnaire', referenceApp)],
   ['reference request linked to another candidate', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { candidate: candidate.id })],
   ['response detached from its nomination', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { referees: archivedRequest.referees.slice(1) })],
   ['restored reference link credential', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { referees: archivedRequest.referees.map(r => ({ ...r, invite: { ...r.invite, hash: 'a'.repeat(64) } })) })],
   ['missing listing post', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { post: 'missing-post' })],
   ['missing listing reviewer', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { reviewedBy: 'missing-reviewer' })],
   ['active restored listing review', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { enabled: true })],
   ['missing authorization application', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { application: 'missing-application' })],
   ['wrong authorization candidate', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { candidate: candidate.id })],
   ['active restored authorization', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { historical: false })],
   ['detached authorization version', (_d,_b,items) => { const r = agencyRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.history[0].version = 99; r.value = JSON.stringify(value) }],
   ['missing employer review', (_d,_b,items) => { const r = agencyRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.versions[0].legalReview = ''; r.value = JSON.stringify(value) }],
   ['wrong authorization identity', (_d,_b,items) => { const r = agencyRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.history[0].identity.candidate = candidate.id; r.value = JSON.stringify(value) }],
   ['missing take-home assignment', (_d,_b,items) => removeAgency(items, 'take-home', assessment.app.id)],
   ['missing take-home application', (_d,_b,items) => changeAgency(items, 'take-home', assessment.app.id, { application: 'missing-application' })],
   ['wrong take-home candidate', (_d,_b,items) => changeAgency(items, 'take-home', assessment.app.id, { candidate: candidate.id })],
   ['wrong take-home version', (_d,_b,items) => changeAgency(items, 'take-home-submission', assessmentSubmission.id, { version: 99 })],
   ['missing take-home original', (_d,_b,items) => removeAgency(items, 'blob', assessmentSubmission.files[0])],
   ['wrong take-home file relationship', (_d,_b,items) => changeAgency(items, 'document', assessmentSubmission.files[0], { application: application.id })],
   ['wrong take-home file version', (_d,_b,items) => changeAgency(items, 'document', assessmentSubmission.files[0], { takeHomeVersion: 99 })],
   ['detached take-home grade', (_d,_b,items) => changeAgency(items, 'take-home-grade', assessmentGrade.id, { submission: 'missing-submission' })],

   ['missing referral original', (_d,_b,items) => removeAgency(items, 'blob', referralFile.id)],
   ['missing referral member', (_d,_b,items) => removeAgency(items, 'member', 'archive-employee@example.test')],
   ['missing agency reference', (_d,_b,items) => changeAgency(items, 'agency-submission', pending.id, { agency: 'missing-agency' })],
   ['missing agency vacancy', (_d,_b,items) => changeAgency(items, 'agency-job', agency.id + ':' + vacancy.id, { vacancy: 'missing-vacancy' })],
   ['missing agency member', (_d,_b,items) => removeAgency(items, 'member', agency.email)],
   ['mixed agency capabilities', (_d,_b,items) => changeAgency(items, 'member', agency.email, { roles: ['agency', 'admin'] })],
   ['agency private grant', (_d,_b,items) => changeAgency(items, 'member', agency.email, { seePrivate: true })],
   ['agency agent', (_d,_b,items) => changeAgency(items, 'member', agency.email, { agent: true, actsFor: 'owner@example.test' })],
   ['missing agency original', (_d,_b,items) => removeAgency(items, 'blob', pendingFile.id)],
   ['tampered agency original', (_d,_b,items) => changeAgency(items, 'blob', pendingFile.id, { base64: Buffer.from('TAMPERED-AGENCY-ORIGINAL').toString('base64') })],
   ['missing accepted agency candidate', (_d,_b,items) => changeAgency(items, 'agency-submission', accepted.id, { candidate: 'missing-candidate' })],
   ['missing accepted agency application', (_d,_b,items) => changeAgency(items, 'agency-submission', accepted.id, { application: 'missing-application' })],
   ['unrelated accepted agency candidate', (_d,_b,items) => changeAgency(items, 'agency-submission', accepted.id, { candidate: candidate.id })],
   ['dangling merged candidate', (_d,_b,items)=>changePerson(items,a.id,{mergedInto:'missing-person'})],
   ...[null,42,{},[],false,''].map(value=>['malformed merged target '+JSON.stringify(value),(_d,_b,items)=>changePerson(items,a.id,{mergedInto:value})]),
   ['self merge', (_d,_b,items)=>changePerson(items,a.id,{mergedInto:a.id})],
   ['merge cycle', (_d,_b,items)=>changePerson(items,a.id,{mergedInto:c.id,mergedFrom:[b.id]})],
   ['merge into tombstone', (_d,_b,items)=>changePerson(items,a.id,{mergedInto:deleted.id})],
   ['transitive rather than immediate mergedFrom', (_d,_b,items)=>changePerson(items,a.id,{mergedFrom:[b.id,c.id]})],
   ['bytes with recomputed envelope', (d, b) => { b.base64 = Buffer.from('ALTERED-ARCHIVE-DOCUMENT').toString('base64') }],
   ['digest', d => { d.sha256 = '0'.repeat(64) }],
   ['decoded size', d => { d.size += 1 }],
   ['invalid base64', (d, b) => { b.base64 = 'not!base64' }],
   ['noncanonical base64', (d, b) => { b.base64 = 'YQ==' .replace('Q', 'R'); d.size = 1; d.sha256 = createHash('sha256').update('a').digest('hex') }],
   ['empty bytes', (d, b) => { b.base64 = ''; d.size = 0; d.sha256 = createHash('sha256').update('').digest('hex') }],
   ['media mismatch', (d, b) => { b.mediaType = 'application/pdf' }],
   ['malformed media type', (d, b) => { d.mediaType = b.mediaType = 'text/plain\r\nInjected: yes' }],
   ['missing blob', (_d, _b, items) => removeAgency(items, 'blob', doc.id)],
   ['malformed blob JSON', (_d, _b, _items, row) => { row.value = '{broken' }],
   ['missing candidate reference', d => { d.candidate = 'no-such-candidate' }],
   ['missing vacancy reference', (_d, _b, items) => { const row = items.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'application').row; row.value = JSON.stringify({ ...JSON.parse(row.value), vacancy: 'no-such-vacancy' }) }],
   ['missing document application', d => { d.application = 'no-such-application' }],
   ['orphan blob document', (_d, _b, items) => removeAgency(items, 'document', doc.id)],
   ...['interview', 'interview-note', 'scorecard', 'stage-event', 'message', 'offer', 'receipt', 'monitoring'].map(kind => ['detached ' + kind, (_d, _b, items) => {
    const row = items.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === kind).row
    row.value = JSON.stringify({ ...JSON.parse(row.value), application: 'no-such-application' })
   }]),
   ['detached hiring application', (_d, _b, items) => { const row = items.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'application').row; row.value = JSON.stringify({ ...JSON.parse(row.value), candidate: 'no-such-candidate' }) }],
   ['restricted-kind contradiction', d => { d.kind = 'right-to-work'; d.restricted = false }],
  ]
  async function archive(mutate) {
   const items = structuredClone(originalItems), manifest = structuredClone(records[0])
   const docRow = agencyRow(items, 'document', doc.id)
   const blobRow = agencyRow(items, 'blob', doc.id)
   const document = JSON.parse(docRow.value), blob = JSON.parse(blobRow.value)
   mutate?.(document, blob, items, blobRow)
   docRow.value = JSON.stringify(document)
   if (blobRow.value !== '{broken') blobRow.value = JSON.stringify(blob)
   const counts = new Map()
   for (const item of items) if (item.kind === 'row') { item.index = counts.get(item.table) ?? 0; counts.set(item.table, item.index + 1) }
   for (const table of manifest.tables) table.count = counts.get(table.name) ?? 0
   manifest.partCount = 1
   const part = await makePart(0, items), verifier = new ContentVerifier(manifest), whole = new ArchiveVerifier(manifest)
   for (const item of items) verifier.add(item)
   whole.add(part)
   const closing = { ...records.at(-1), partCount: 1, contentHash: verifier.digest(), archiveHash: whole.digest() }
   const bytes = new TextEncoder().encode([manifest, part, closing].map(r => JSON.stringify(r)).join('\n') + '\n')
   // The attacker recomputed the entire envelope correctly: semantic validation must refuse.
   for await (const ignored of readArchive(new ReadableStream({ start(c) { c.enqueue(bytes); c.close() } }))) {}
   return { manifest, part, closing }
  }
  for (const [name, mutate] of mutations) {
   const { manifest, part, closing } = await archive(mutate)
   const id = await target.imports.create(manifest)
   try {
    await target.imports.uploadPart(id, 0, part)
    await assert.rejects(() => target.imports.finalize(id, { contentHash: closing.contentHash, archiveHash: closing.archiveHash }), e => e.code === 'lodge_staged_validation', name)
    assert.equal((await target.imports.status(id)).phase, 'staging')
    assert.equal((await dst.db.prepare('SELECT COUNT(*) AS n FROM l_records').first()).n, 0, `${name} published rows`)
    assert.equal((await dst.db.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first()).n, 0, `${name} published import custody`)
   } finally { await target.imports.abort(id) }
  }
  const valid = await archive(), invalid = []
  for (const name of ['detached hiring application','dangling merged candidate','merge cycle','missing agency original']) invalid.push([name,await archive(mutations.find(([label])=>label===name)[1])])
  const id = await target.imports.create(valid.manifest)
  await target.imports.uploadPart(id, 0, valid.part)
  await target.imports.finalize(id, { contentHash: valid.closing.contentHash, archiveHash: valid.closing.archiveHash })
  assert.equal((await target.imports.status(id)).phase, 'complete')
  // The restored owner is the same person and signs in with an ordinary emailed link.
  const owner = await dst.signIn('owner@example.test')
  const restoredReferences = (await dst.state(owner)).references
  assert.deepEqual(restoredReferences.records.find(r => r.id === answeredReferee.id), referenceResponse)
  const restoredRequest = restoredReferences.requests.find(r => r.application === referenceApp)
  assert.deepEqual(restoredRequest.referees.map(r => [r.id, r.submitted, r.needsNewLink]), [
   [answeredReferee.id, true, true], [pendingReferee.id, false, true],
  ])
  assert.equal((await dst.send(pendingLink.path)).status, 404)
  assert.equal((await dst.send(pendingLink.path, formFields({ [questionId]: answer, consent: 'yes' }))).status, 404)
  const restoredListing = (await dst.state(owner)).vacancies.find(v => v.id === vacancy.id).jobPostingSettings.find(x => x.post === listingPost.id)
  assert.equal(restoredListing.review.enabled, false, 'restored metadata is historical until fresh human review')
  assert.equal(restoredListing.review.metadata.addresses[0].streetAddress, '100 Synthetic Street')
  const restoredListingPage = await dst.send('/jobs/' + listingPost.slug)
  assert.equal(restoredListingPage.status, 200)
  assert.deepEqual(structuredListings(restoredListingPage.text), [])
  assert.equal((await dst.db.prepare('SELECT COUNT(*) AS n FROM l_app_credentials').first()).n, 0)
  assert.equal((await dst.send('/api/integrations/v1/applications', undefined, '', { authorization: 'Bearer ' + appToken })).status, 401)
  assert.deepEqual((await dst.send('/api/lodge/integrations', undefined, owner)).value.credentials, [])
  assert.deepEqual((await dst.send('/api/lodge/audit', undefined, owner)).value.events, audit.events)
  const reissued = await dst.command('reference-link', { application: referenceApp, referee: pendingReferee.id }, owner)
  assert.equal((await dst.send(reissued.path)).status, 200)
  const download = await dst.send('/api/lodge/download/document/' + doc.id, undefined, owner)
  assert.equal(download.status, 200)
  assert.equal(download.text, 'ORIGINAL-ARCHIVE-DOCUMENT')
  assert.equal(createHash('sha256').update(download.text).digest('hex'), doc.sha256)
  assert.equal((await dst.send('/api/lodge/agency/file/' + pendingFile.id, undefined, owner)).text, 'AGENCY-FROZEN-ORIGINAL')
  assert.equal((await dst.send('/api/lodge/download/document/' + accepted.files[0].id, undefined, owner)).text, 'AGENCY-FROZEN-ORIGINAL')
  const restoredAssessment = (await dst.state(owner)).takeHomes
  assert.equal(restoredAssessment.assignments.find(r => r.id === assessment.app.id).versions[0].instructions, 'Synthetic archive instructions')
  assert.equal(restoredAssessment.assignments.find(r => r.id === assessment.app.id).candidate, assessmentSurvivor.id)
  assert.equal(restoredAssessment.grades.some(g => g.assessment === assessment.app.id), false, 'restore preserves independent feedback privacy')
  assert.equal((await dst.send('/api/lodge/download/document/' + assessmentSubmission.files[0], undefined, owner)).text, assessmentOriginal)
  assert.equal((await dst.send('/api/lodge/download/document/' + assessmentRecord.versions[0].attachment, undefined, owner)).text, assessmentOriginal)
  assert.equal((await dst.send(assessment.base, undefined, assessment.cookie)).status, 401, 'source candidate sessions do not travel')
  const restoredCandidate = await dst.signIn(assessment.person.email)
  assert.match((await dst.send(assessment.base, undefined, restoredCandidate)).text, /Submission received/)
  assert.equal((await dst.send(assessment.base + '/files/' + assessmentSubmission.files[0], undefined, restoredCandidate)).text, assessmentOriginal)
  const restoredAuthorization = (await dst.state(owner)).backgroundAuthorizations.records.find(r => r.application === assessment.app.id)
  assert.equal(restoredAuthorization.historical, true)
  assert.equal(restoredAuthorization.state, 'agreed')
  assert.match((await dst.send(authorizationPath(assessment.receipt), undefined, restoredCandidate)).text, /Historical restored evidence/)
  assert.equal((await dst.send(authorizationPath(assessment.receipt), { ...authorizationAnswer, responseId: 'synthetic-lodge-restored-new-agreement' }, restoredCandidate)).status, 409, 'restored evidence cannot acquire fresh agreement or authorize an order')
  assert.equal((await dst.send(authorizationPath(assessment.receipt), authorizationAnswer, restoredCandidate)).status, 409, 'merged historical identity cannot replay into fresh permission')
  assert.equal((await dst.state(owner)).backgroundAuthorizations.records.find(r => r.application === assessment.app.id).history.length, 1)
  const restoredGrader = await dst.signIn(assessment.graders[0])
  assert.equal((await dst.state(restoredGrader)).takeHomes.grades.find(g => g.id === assessmentGrade.id).takeaways, assessmentGrade.takeaways)
  const employeeRestored = await dst.signIn('archive-employee@example.test')
  assert.equal((await dst.send('/api/lodge/referral/file/' + referralFile.id, undefined, employeeRestored)).text, 'REFERRAL-FROZEN-ORIGINAL')
  assert.equal((await dst.state(employeeRestored)).referrals.submissions[0].name, 'Referral archive applicant')
  const agencyPerson = await dst.signIn(agency.email)
  assert.equal((await dst.send('/api/lodge/state', undefined, agencyPerson)).status, 403, 'restored revoked agency stays revoked')
  const restored=await dst.send('/api/lodge/download/candidate/'+a.id,undefined,owner)
  assert.equal(restored.status,200)
  assert.deepEqual(restored.value.candidate.mergedFrom,[b.id])
  assert.deepEqual(restored.value.mergedCandidates.find(person=>person.id===b.id).mergedFrom,[c.id])
  assert.deepEqual(restored.value.mergedCandidates.map(person=>person.id).sort(),[b.id,c.id].sort())
  assert.equal(JSON.parse((await dst.db.prepare("SELECT value FROM l_records WHERE kind='candidate' AND id=?").bind(deleted.id).first()).value).deleted,true)
  const nonempty = await target.imports.create(valid.manifest)
  try {
   await target.imports.uploadPart(nonempty, 0, valid.part)
   await assert.rejects(() => target.imports.finalize(nonempty, { contentHash: valid.closing.contentHash, archiveHash: valid.closing.archiveHash }), /target_not_empty/)
  } finally { await target.imports.abort(nonempty) }
  await dst.close(); dst = null
  await checkCliPolicy(valid, invalid, doc.id)
 } finally { if (dst) await dst.close(); else if (!sourceClosed) await src.close() }
})
