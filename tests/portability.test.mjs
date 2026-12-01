import { authorizationReview, authorizationPath } from './background-authorization-flow.mjs'
import { structuredListings } from './office-job-posting-flow.mjs'
import { form as formFields, seedTakeHome, file as assessmentFile, original as assessmentOriginal } from './take-home-flow.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
import { createHash, randomBytes } from 'node:crypto'
import { BUSINESS, harness } from './harness.mjs'
import { createPortability, readArchive, makePart } from '@runeditrun/rer/modules/portability'
import { ArchiveVerifier, ContentVerifier } from '@runeditrun/rer/modules/portability/format'
import policy from '../scripts/installer/portability-policy.mjs'
import { checkCliPolicy } from './portability-cli.mjs'
import { seedReplacementArchive } from './esign-driver.mjs'

test('LDG-015 actual seed restore policy rejects broken records and lineage before publication', async () => {
 const webhookEndpoint = 'https://archive.example.com/stage-changes'
 const src = await harness({ bindings: { INSTALLATION_KEY: randomBytes(32).toString('hex') },
  outboundService: request => new Response(null, { status: request.url === webhookEndpoint ? 204 : 502 }) })
 let dst, sourceClosed = false
 try {
  await src.command('business', { ...BUSINESS, scorecardDueHours: 12 })
  const brand = { intro: 'Local archive careers example.', primaryColor: '#26583c', backgroundColor: '#fbfcf7', textColor: '#202b24' }
  await src.command('careers-brand', brand)
  const { candidate } = await src.command('candidate', { name: 'Archive candidate', email: 'archive@example.test', source: 'Direct', consentBasis: 'manual' })
  const listingOffice = await src.command('office', { name: 'New York, NY' })
  let vacancy = await src.command('vacancy', { title: 'Archive role', officeId: listingOffice.id, location: 'New York', headcount: 1, compensation: { currency: 'USD', min: 100, max: 200, period: 'year' } })
  vacancy = await src.command('rubric', { id: vacancy.id, criteria: [{ name: 'Experience', description: 'Previous work example' }] })
  vacancy = await src.command('interview-plan', { id: vacancy.id, plan: [{ name: 'Review', stageName: 'Interview' }] })
  vacancy = await src.command('field-schema', { id: vacancy.id, fields: [
   { id: 'region', name: 'Preferred region', record: 'candidate', type: 'text' },
   { id: 'available', name: 'Weekend availability', record: 'application', type: 'boolean' },
   { id: 'cost-center', name: 'Cost center', record: 'vacancy', type: 'text' },
  ] })
  const [region, available, costCenter] = vacancy.customSchema.map(field => field.id)
  await src.command('hiring-view', { id: vacancy.id, views: [{ id: 'weekday', name: 'Weekday applicants', filters: [{ field: available, equals: false }] }] })
  await src.command('field-values', { vacancy: vacancy.id, values: { [costCenter]: 'OPS-41' } })
  const approval = await src.command('request-vacancy-approval', { id: vacancy.id, approver: 'owner@example.test' })
  await src.command('decide-approval', { id: approval.id, decision: 'approved', version: approval.version, reason: 'Approved' })
  await src.command('publish', { id: vacancy.id })
  const expense = await src.command('recruiting-expense', { vacancy: vacancy.id, date: '2026-12-01', label: 'Archive assessment expense', amountCents: 42000 })
  const application = await src.command('apply', { candidate: candidate.id, vacancy: vacancy.id, source: 'Archive test' })
  const capture = { pageUrl: 'https://profiles.example.test/archive', selectedText: 'Synthetic archived experience', consentNote: 'Candidate agreed to be considered' }
  const draft = { ...capture, name: 'Archived browser prospect', email: 'browser-prospect@example.test', vacancy: vacancy.id }
  const preview = await src.send('/api/lodge/prospect-capture/preview', draft, src.owner)
  assert.equal(preview.status, 200)
  const saved = await src.send('/api/lodge/prospect-capture/save', { ...draft, stamp: preview.value.stamp }, src.owner)
  assert.equal(saved.status, 201)
  const prospectApplication = saved.value.application
  const interview = await src.command('interview', { application: application.id, planItem: vacancy.plan[0].id, participants: ['owner@example.test'], slots: ['2026-12-15T15:00:00Z'] })
  await src.command('schedule', { interview: interview.id, slot: 0 })
  const interviewEvent = await src.db.prepare('SELECT sequence,id,uri,event FROM agent_door_events WHERE uri=?').bind(`lodge://interview/${interview.id}`).first()
  assert.equal(JSON.parse(interviewEvent.event).type, 'interview.booked')
  await src.command('transcript-consent', { interview: interview.id, participant: 'candidate', decision: 'agreed', policyConfirmed: true, version: 0 })
  await src.command('transcript-consent', { interview: interview.id, participant: 'self', decision: 'agreed', version: 0 })
  const review = '/api/lodge/kit/' + interview.id + '?review=transcript'
  const citation = { application: application.id, interview: interview.id, citation: { version: 1, passage: 0, criterion: vacancy.rubrics.at(-1).criteria[0].id } }
  await src.command('save-transcript', { interview: interview.id, version: 0, text: '00:04 Candidate: I supervised 12 staff.' })
  const olderNote = await src.command('note', citation)
  await src.command('save-transcript', { interview: interview.id, version: 1, text: '00:04 Candidate: I supervised 20 staff.' })
  const currentNote = await src.command('note', { ...citation, citation: { ...citation.citation, version: 2 } })
  const originalReview = (await src.send(review, undefined, src.owner)).value
  assert.equal(originalReview.transcriptReview.consented, true)
  await src.command('note', { application: application.id, text: 'Archive interview evidence' })
  await src.command('scorecard', { application: application.id, ratings: {}, evidence: {} })
  await src.command('message', { application: application.id, purpose: 'other', subject: 'Archive message', body: 'Interview details' })
  await src.command('offer', { application: application.id, title: 'Archive role', salary: { currency: 'USD', amount: 150, period: 'year' }, startDate: '2026-12-20' })
  const publicVacancy = (await src.state()).vacancies.find(v => v.id === vacancy.id)
  const questionnaire = new FormData()
  for (const [key, value] of Object.entries({
   vacancy: vacancy.id, language: 'en', version: '0', intent: 'publish', reviewed: 'yes',
   title: 'Synthetic archive questionnaire', notice: 'Synthetic reviewed notice', consentLabel: 'Agree to submit', declineLabel: 'Decline',
   'eeo-0-text': 'Synthetic EEO question', 'eeo-0-choices': 'Synthetic archived choice\nAnother choice',
   'ofccp-veteran-0-text': 'Synthetic veteran question', 'ofccp-veteran-0-choices': 'Yes\nNo',
  })) questionnaire.set(key, value)
  assert.equal((await src.send('/enterprise/applicant-flow', questionnaire, src.owner)).status, 303)
  const form = new FormData()
  for (const [key,value] of Object.entries({ name: 'Public archive applicant', email: 'public@example.test', consent: 'yes', noticeVersion: '1', accommodation: 'Accessible room', selfIdentificationVersion: '1', selfIdentificationConsent: 'yes', 'self-id-1': '1', 'self-id-2': 'declined', ['cf-' + region]: 'North', ['cf-' + available]: 'false' })) form.append(key,value)
  assert.equal((await src.send('/jobs/' + publicVacancy.slug, form)).status, 200)
  const applicantFlow = '/api/lodge/download/applicant-flow?detail=1&job=' + vacancy.id
  const sourceIdentification = (await src.state()).restricted.find(row => row.type === 'self-identification')
  assert.deepEqual(sourceIdentification.responses, [
   { question: '1', status: 'answered', answer: 'Synthetic archived choice' }, { question: '2', status: 'declined' },
  ])
  questionnaire.set('version', '1')
  questionnaire.set('title', 'Synthetic current questionnaire')
  assert.equal((await src.send('/enterprise/applicant-flow', questionnaire, src.owner)).status, 303)
  const { application: rejectionApp } = await src.command('candidate', { name: 'Archive rejection applicant', email: 'archive-rejection@example.test', source: 'Archive test', consentBasis: 'manual', vacancy: vacancy.id })
  const template = await src.command('rejection-template', { name: 'Archive rejection template', language: 'en', subject: 'Your application', body: 'Thank you, {candidate_name}.' })
  await src.command('move', { application: rejectionApp.id, to: 'rejected', closeReason: 'skills', send: 'now', template: template.id })
  const rejection = (await src.state()).rejectionEmails.find(m => m.application === rejectionApp.id)
  const rejectionApproval = await src.command('request-rejection-approval', { id: rejection.id, approver: 'owner@example.test' })
  await src.command('decide-approval', { id: rejectionApproval.id, version: rejectionApproval.version, decision: 'approved', reason: 'Reviewed exact rejection email' })
  const doc = await src.command('document', { candidate: candidate.id, name: 'resume.txt', kind: 'resume', mediaType: 'text/plain', base64: Buffer.from('ORIGINAL-ARCHIVE-DOCUMENT').toString('base64') })
  // CRM-005: both pending originals and accepted, subsequently merged people travel.
  const agency = await src.command('agency', { name: 'Archive Recruiting', email: 'archive-agency@example.test' })
  await src.command('agency-job', { agency: agency.id, vacancy: vacancy.id, feeTerms: 'USD 2,000 on start' })
  assert.equal((await src.send('/api/lodge/invite', { email: agency.email }, src.owner)).status, 200)
  const mailRows = await src.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence DESC').all()
  const mail = mailRows.results.map(r => JSON.parse(r.message)).find(m => m.to.includes(agency.email))
  const token = new URL(mail.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
  const agencyCookie = (await src.send('/auth/confirm', { token })).cookie
  const screeningQuestion = await src.command('question', { text: 'Years operating a forklift', type: 'number' })
  await src.command('job-questions', { id: vacancy.id, questions: [{ question: screeningQuestion.id }] })
  await src.command('screening-rule', { vacancy: vacancy.id, question: screeningQuestion.id, name: 'Forklift experience', when: { below: 1 }, then: { kind: 'propose-reject', reason: 'Requires one year of forklift experience', closeReason: 'certification' } })
  const { questionFormVersion } = (await src.state(agencyCookie)).agencyPortal.jobs.find(job => job.id === vacancy.id)
  const submission = { vacancy: vacancy.id, name: 'Agency archive applicant', email: 'agency-applicant@example.test', consentNote: 'Candidate agreed to this submission', confirmed: true, resume: { name: 'agency.txt', mediaType: 'text/plain', base64: Buffer.from('AGENCY-FROZEN-ORIGINAL').toString('base64') } }
  const withAnswers = years => ({ ...submission, questionFormVersion, answers: { [screeningQuestion.id]: years } })
  const pending = await src.command('agency-submit', withAnswers('2'), agencyCookie)
  const toAccept = await src.command('agency-submit', { ...withAnswers('0.5'), name: 'Accepted agency applicant', email: 'accepted-agency@example.test' }, agencyCookie)
  await src.command('question', { id: screeningQuestion.id, text: 'Years operating a forklift at your most recent job', type: 'number' })
  const accepted = await src.command('agency-review', { id: toAccept.id, outcome: 'Accepted-credited', reason: 'Consent and ownership reviewed' })
  const placement = await src.command('offer', { application: accepted.application, opening: publicVacancy.openings[0].id, title: vacancy.title, salary: { currency: 'USD', amount: 150, period: 'year' }, startDate: '2099-12-20' })
  const placementApproval = await src.command('request-offer-approval', { id: placement.id, approver: 'owner@example.test' })
  await src.command('decide-approval', { id: placementApproval.id, decision: 'approved', version: placementApproval.version, reason: 'Approved' })
  await src.command('offer-outcome', { id: placement.id, outcome: 'accepted', reason: 'Recorded acceptance' })
  const { fees } = await src.command('agency-fee', { id: accepted.id, label: 'Archive placement fee', amountCents: 30000, status: 'due' })
  const survivor = (await src.command('candidate', { name: 'Merged agency applicant', source: 'Direct', consentBasis: 'manual' })).candidate
  await src.command('review-duplicate', { keep: survivor.id, other: accepted.candidate, decision: 'merge', reason: 'Same person' })
  const pendingSubmission = (await src.state(agencyCookie)).agencyPortal.submissions.find(s => s.id === pending.id)
  const pendingFile = pendingSubmission.files[0]
  await src.command('agency', { ...agency, active: false })
  await src.command('job-questions', { id: vacancy.id, questions: [] })
  const employee = await src.member('archive-employee@example.test', ['employee'], 'Archive Employee')
  const referral = await src.command('referral-submit', { vacancy: vacancy.id, name: 'Referral archive applicant', email: 'referral-archive@example.test', consentNote: 'Candidate agreed to sharing the resume', confirmed: true, resume: { name: 'referral.txt', mediaType: 'text/plain', base64: Buffer.from('REFERRAL-FROZEN-ORIGINAL').toString('base64') } }, employee)
  const referralFile = (await src.state(employee)).referrals.submissions.find(r => r.id === referral.id).files[0]
  const agencyRuleMatch = (await src.state()).ruleMatches.find(match => match.application === accepted.application)
  assert.equal(agencyRuleMatch.intakePath, 'Agency submission')

  const feeds = { linkedin: { companyId: '12345', email: 'linkedin@example.test' }, indeed: { email: 'indeed@example.test' } }
  const listingJob = await src.command('job-post', { vacancy: vacancy.id, title: 'Synthetic archive listing', description: 'Review incoming materials for quality, coordinate with the warehouse team, and record inventory movements at the end of each shift.', locations: [listingOffice.id], destinations: ['careers', 'linkedin', 'indeed'], feeds })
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
  const signing = await seedReplacementArchive(src)
  const appCredential = await src.send('/api/lodge/integrations', { name: 'Synthetic archive app', jobs: [vacancy.id], fields: ['identity'] }, src.owner)
  assert.equal(appCredential.status, 200, appCredential.text)
  const appToken = appCredential.value.token
  const appHash = createHash('sha256').update(appToken).digest('hex')
  const webhookApproval = await src.send('/api/lodge/integrations/webhooks', {
   name: 'Synthetic archive receiver', endpoint: webhookEndpoint, jobs: [vacancy.id], approved: true,
  }, src.owner)
  assert.equal(webhookApproval.status, 201)
  const webhookId = webhookApproval.value.webhook.id
  await src.command('move', { application: application.id, to: vacancy.stages[1].id, reason: 'Archive stage change' })
  const delivered = (await src.send('/api/lodge/integrations', undefined, src.owner)).value.webhooks.find(x => x.id === webhookId).deliveries[0]
  assert.equal(delivered.attempts[0].httpStatus, 204)
  await src.command('business', { ...BUSINESS, scorecardDueHours: 12, retentionDays: 180, privacyNotice: 'https://archive-employer.example.test/applicant-privacy' })
  const sourceBusiness = (await src.state()).business
  const sourceFlow = await src.send(applicantFlow, undefined, src.owner)
  assert.equal(sourceFlow.status, 200, sourceFlow.text)
  const vacancyDownload = '/api/lodge/download/vacancy/' + vacancy.id
  const originalHistory = (await src.send(vacancyDownload, undefined, src.owner)).value
  const originalPublic = originalHistory.candidates.find(c => c.email === 'public@example.test')
  const originalApplication = originalHistory.applications.find(a => a.candidate === originalPublic.id)
  assert.equal(originalPublic.customValues[region], 'North')
  assert.equal(originalApplication.customValues[available], false)
  assert.equal(originalHistory.vacancy.customValues[costCenter], 'OPS-41')
  // OPS-001: the complete audit round-trips through the archive unchanged, with no erased person's text in it.
  const audit = (await src.send('/api/lodge/audit', undefined, src.owner)).value
  assert.ok(audit.total > 20 && audit.events.some(e => e.action === 'candidate-deleted' && e.record === 'candidate:' + deleted.id) && !JSON.stringify(audit).includes('Deleted person'))
  const cohortPath = '/api/lodge/reports/cohort?vacancy=' + vacancy.id
  const costsBefore = (await src.send(cohortPath, undefined, src.owner)).value.costs
  assert.deepEqual([costsBefore.totalCents, costsBefore.perHireCents], [72000, 72000])
  const service = await createPortability({ db: src.db, policy })
  const exportId = await service.exports.create()
  while ((await service.exports.advance(exportId, { maxParts: 16 })).phase === 'building') {}
  const records = []
  for await (const record of readArchive(await service.exports.download(exportId))) records.push(record)
  const originalItems = records.filter(r => r.kind === 'part').flatMap(p => p.items)
  const signingRows = originalItems.filter(i => i.kind === 'row' && i.row.kind === 'esign-envelope').map(i => JSON.parse(i.row.value))
  assert.deepEqual(signingRows.map(e => e.status).sort(), ['completed', 'completed', 'voided'])
  for (const envelope of signingRows) {
   assert.equal(envelope.linkHash, null)
   assert.equal(envelope.gate.current, null)
   assert.equal(envelope.gate.sessions.length, 0)
   if (envelope.copy) assert.equal(envelope.copy.linkHash, null)
  }
  const archiveReference = originalItems.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'reference-request' && i.row.id === referenceApp)
  const archivedRequest = JSON.parse(archiveReference.row.value)
  assert.equal(archivedRequest.candidate, assessmentSurvivor.id)
  assert.deepEqual(archivedRequest.referees.map(r => r.invite), [{ expiresAt: answeredLink.expiresAt }, { expiresAt: pendingLink.expiresAt }])
  assert.equal(records[0].tables.some(t => t.name === 'l_app_credentials'), false)
  assert.deepEqual(originalItems.find(item => item.kind === 'row' && item.table === 'agent_door_events' && item.row.id === interviewEvent.id)?.row, interviewEvent)
  assert.equal(JSON.stringify(records).includes(appToken), false)
  assert.equal(JSON.stringify(records).includes(appHash), false)
  const archivedWebhook = originalItems.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'stage-webhook')
  const savedWebhook = JSON.parse(archivedWebhook.row.value)
  assert.ok(savedWebhook.revokedAt && savedWebhook.endpoint === '' && savedWebhook.keyDigest === '' && savedWebhook.authorSession === '')
  assert.ok(!JSON.stringify(records).includes(webhookApproval.value.secret))
  for (const item of originalItems.filter(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === 'receipt')) {
   const receipt = JSON.parse(item.row.value)
   assert.equal(receipt.recoveryHash, undefined, 'receipt recovery credentials never travel in an installation archive')
  }
  await service.exports.abort(exportId)
  // Stop the source before opening the destination: a single live Worker at a time.
  await src.close(); sourceClosed = true
  dst = await harness({ claim: false, bindings: {
   APPLICANT_PRIVACY_NOTICE: 'https://destination.example.test/unconfirmed-privacy',
   ACCOMMODATION_CONTACT: 'destination@example.test',
   APPLICANT_RETENTION_DAYS: '90',
  } })
  const target = await createPortability({ db: dst.db, policy })
  const changePerson = (items,id,changes) => {
   const row=items.find(i=>i.kind==='row'&&i.table==='l_records'&&i.row.kind==='candidate'&&i.row.id===id).row
   row.value=JSON.stringify({...JSON.parse(row.value),...changes})
  }
  const archiveRow = (items, kind, id) => items.find(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === kind && i.row.id === id).row
  const changeAgency = (items, kind, id, changes) => {
   const row = archiveRow(items, kind, id)
   row.value = JSON.stringify({ ...JSON.parse(row.value), ...changes })
  }
  const removeAgency = (items, kind, id) => items.splice(items.findIndex(i => i.kind === 'row' && i.table === 'l_records' && i.row.kind === kind && i.row.id === id), 1)
  const mutations = [
   ['detached browser capture', (_d,_b,items) => changeAgency(items, 'prospect-capture', prospectApplication, { application: 'missing-application' })],
   ['unsafe captured URL', (_d,_b,items) => changeAgency(items, 'prospect-capture', prospectApplication, { pageUrl: 'data:text/html,invalid' })],
   ['replacement points to another application', (_d,_b,items) => changeAgency(items, 'offer', signing.replacement.id, { application: application.id })],
   ['missing signed replacement', (_d,_b,items) => removeAgency(items, 'offer', signing.replacement.id)],
   ['live restored signing request', (_d,_b,items) => changeAgency(items, 'esign-envelope', signing.pending.sent.id, { status: 'active' })],
   ['active archived webhook', (_d,_b,items) => changeAgency(items, 'stage-webhook', webhookId, { revokedAt: null })],
   ['detached webhook delivery', (_d,_b,items) => changeAgency(items, 'stage-webhook-delivery', delivered.id, { event: 'missing-stage-event' })],
   ['altered webhook payload', (_d,_b,items) => changeAgency(items, 'stage-webhook-delivery', delivered.id, { to: 'another-stage' })],
   ['empty webhook history', (_d,_b,items) => changeAgency(items, 'stage-webhook-delivery', delivered.id, { attempts: [] })],
   ['malformed webhook history', (_d,_b,items) => changeAgency(items, 'stage-webhook-delivery', delivered.id, { attempts: { status: 'accepted' } })],
   ['live archived attempt', (_d,_b,items) => changeAgency(items, 'stage-webhook-delivery', delivered.id, { attempts: [{ ...delivered.attempts[0], status: 'sending' }, ...delivered.attempts] })],
   ['detached recruiting expense', (_d,_b,items) => changeAgency(items, 'recruiting-expense', expense.id, { vacancy: 'missing-vacancy' })],
   ['invalid recruiting expense date', (_d,_b,items) => changeAgency(items, 'recruiting-expense', expense.id, { date: '2026-02-30' })],
   ['invalid recruiting expense amount', (_d,_b,items) => changeAgency(items, 'recruiting-expense', expense.id, { amountCents: '42000' })],
   ['invalid agency fee recording date', (_d,_b,items) => changeAgency(items, 'agency-submission', accepted.id, { fees: [{ ...fees[0], recordedAt: 'invalid date' }] })],
   ['missing reference questionnaire', (_d,_b,items) => removeAgency(items, 'reference-questionnaire', referenceApp)],
   ['reference request linked to another candidate', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { candidate: candidate.id })],
   ['response detached from its nomination', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { referees: archivedRequest.referees.slice(1) })],
   ['restored reference link credential', (_d,_b,items) => changeAgency(items, 'reference-request', referenceApp, { referees: archivedRequest.referees.map(r => ({ ...r, invite: { ...r.invite, hash: 'a'.repeat(64) } })) })],
   ['missing questionnaire job', (_d,_b,items) => changeAgency(items, 'self-identification-form', vacancy.id + ':en', { vacancy: 'missing-job' })],
   ['missing questionnaire settings', (_d,_b,items) => removeAgency(items, 'self-identification-form', vacancy.id + ':en')],
   ['malformed response snapshot', (_d,_b,items) => changeAgency(items, 'monitoring', sourceIdentification.id, { questionnaire: null })],
   ['unlisted questionnaire answer', (_d,_b,items) => changeAgency(items, 'monitoring', sourceIdentification.id, { responses: [{ question: '1', status: 'answered', answer: 'Unlisted' }] })],
   ['questionnaire answer without consent', (_d,_b,items) => changeAgency(items, 'monitoring', sourceIdentification.id, { consent: false })],
   ['transcript detached from its interview', (_d,_b,items) => changeAgency(items, 'interview-transcript', interview.id, { interview: 'missing-interview' })],
   ['malformed transcript', (_d,_b,items) => changeAgency(items, 'interview-transcript', interview.id, { transcript: { ...originalReview.transcriptReview.transcript, passages: null } })],
   ['invalid panellist decision', (_d,_b,items) => changeAgency(items, 'interview-transcript', interview.id, { panel: { 'owner@example.test': { by: 'other@example.test', at: new Date().toISOString(), decision: 'agreed' } } })],
   ['citation detached from its transcript', (_d,_b,items) => removeAgency(items, 'interview-transcript', interview.id)],
   ['changed current passage quotation', (_d,_b,items) => changeAgency(items, 'interview-note', currentNote.id, { citation: { ...currentNote.citation, quote: 'Different evidence' } })],
   ['missing listing post', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { post: 'missing-post' })],
   ['missing listing reviewer', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { reviewedBy: 'missing-reviewer' })],
   ['active restored listing review', (_d,_b,items) => changeAgency(items, 'job-posting-review', listingReview.id, { enabled: true })],
   ['missing authorization application', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { application: 'missing-application' })],
   ['wrong authorization candidate', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { candidate: candidate.id })],
   ['active restored authorization', (_d,_b,items) => changeAgency(items, 'background-authorization', assessment.app.id, { historical: false })],
   ['detached authorization version', (_d,_b,items) => { const r = archiveRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.history[0].version = 99; r.value = JSON.stringify(value) }],
   ['missing employer review', (_d,_b,items) => { const r = archiveRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.versions[0].legalReview = ''; r.value = JSON.stringify(value) }],
   ['wrong authorization identity', (_d,_b,items) => { const r = archiveRow(items, 'background-authorization', assessment.app.id); const value = JSON.parse(r.value); value.history[0].identity.candidate = candidate.id; r.value = JSON.stringify(value) }],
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
   ['missing agency answer version', (_d,_b,items) => changeAgency(items, 'agency-submission', pending.id, { answers: [{ ...pendingSubmission.answers[0], version: 99 }] })],
   ['invalid agency answer value', (_d,_b,items) => changeAgency(items, 'agency-submission', pending.id, { answers: [{ ...pendingSubmission.answers[0], value: '2' }] })],
   ['accepted agency answers differ from application', (_d,_b,items) => changeAgency(items, 'application', accepted.application, { answers: [] })],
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
   const docRow = archiveRow(items, 'document', doc.id)
   const blobRow = archiveRow(items, 'blob', doc.id)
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
  assert.deepEqual(await dst.db.prepare('SELECT sequence,id,uri,event FROM agent_door_events WHERE id=?').bind(interviewEvent.id).first(), interviewEvent, 'Restore preserves every field of the retained event and its cursor position')
  // The restored owner is the same person and signs in with an ordinary emailed link.
  const owner = await dst.signIn('owner@example.test')
  assert.deepEqual((await dst.send('/api/lodge/audit', undefined, owner)).value.events, audit.events)
  const restoredState = await dst.state(owner)
  const restoredProspect = restoredState.applications.find(app => app.id === prospectApplication)
  assert.deepEqual(restoredProspect.prospectCapture, capture)
  assert.equal(restoredProspect.source, 'Sourced: extension')
  assert.equal(restoredProspect.credit.who, 'owner@example.test')
  const restoredVacancy = restoredState.vacancies.find(v => v.id === vacancy.id)
  const restoredPost = restoredVacancy.posts.find(p => p.id === listingPost.id)
  assert.deepEqual(restoredPost.feeds, feeds)
  assert.deepEqual(restoredPost.destinations, listingPost.destinations)
  assert.equal(restoredPost.slug, listingPost.slug)
  const restoredListing = restoredVacancy.jobPostingSettings.find(x => x.post === listingPost.id)
  assert.deepEqual(restoredState.business, sourceBusiness, 'all saved business settings and notice versions are restored')
  assert.equal(restoredState.businessSetup, undefined, 'restored settings take precedence over destination setup inputs')
  const restoredCosts = await dst.send(cohortPath, undefined, owner)
  assert.equal(restoredCosts.status, 200, restoredCosts.text)
  assert.deepEqual(restoredCosts.value.costs, costsBefore)
  const restoredExpense = restoredState.recruitingExpenses.find(row => row.id === expense.id)
  assert.deepEqual(restoredExpense, expense)
  assert.deepEqual(restoredState.agencies.flatMap(agency => agency.submissions).find(row => row.id === accepted.id).fees, fees)
  const restoredReferences = restoredState.references
  assert.deepEqual(restoredReferences.records.find(r => r.id === answeredReferee.id), referenceResponse)
  const restoredRequest = restoredReferences.requests.find(r => r.application === referenceApp)
  assert.deepEqual(restoredRequest.referees.map(r => [r.id, r.submitted, r.needsNewLink]), [
   [answeredReferee.id, true, true], [pendingReferee.id, false, true],
  ])
  assert.equal((await dst.send(pendingLink.path)).status, 404)
  assert.equal((await dst.send(pendingLink.path, formFields({ [questionId]: answer, consent: 'yes' }))).status, 404)
  const restoredHistory = (await dst.send(vacancyDownload, undefined, owner)).value
  assert.deepEqual(restoredHistory.vacancy.customSchema, originalHistory.vacancy.customSchema)
  assert.deepEqual(restoredHistory.vacancy.customValues, originalHistory.vacancy.customValues)
  assert.deepEqual(restoredHistory.candidates.find(c => c.id === originalPublic.id).customValues, originalPublic.customValues)
  assert.deepEqual(restoredHistory.applications.find(a => a.id === originalApplication.id).customValues, originalApplication.customValues)
  const savedView = await dst.send('/api/lodge/views/' + vacancy.id + '/weekday', undefined, owner)
  assert.equal(savedView.status, 200)
  assert.deepEqual(savedView.value.applications.map(a => a.id), [originalApplication.id])
  assert.equal((await dst.send('/api/lodge/reports/interviewers', undefined, owner)).value.dueHours, 12)
  assert.ok((await dst.send('/careers/brand.css')).text.includes(brand.primaryColor))
  const restoredReview = (await dst.send(review, undefined, owner)).value
  assert.deepEqual(restoredReview.transcriptReview, originalReview.transcriptReview)
  assert.deepEqual(restoredReview.notes, originalReview.notes)
  assert.equal(restoredReview.notes.find(n => n.id === olderNote.id).citation.quote, 'Candidate: I supervised 12 staff.')
  for (const [kind, id] of [['rejection-template', template.id], ['rejection-email', rejection.id], ['message', rejection.id], ['approval', rejectionApproval.id]]) {
   const exported = archiveRow(originalItems, kind, id)
   const restored = await dst.db.prepare('SELECT value FROM l_records WHERE kind = ? AND id = ?').bind(kind, id).first()
   assert.deepEqual(JSON.parse(restored.value), JSON.parse(exported.value), kind + ' keeps every exported field')
  }
  const restoredRejection = await dst.send('/api/lodge/download/message/' + rejection.id, undefined, owner)
  assert.equal(restoredRejection.status, 200)
  assert.match(restoredRejection.text, /X-Unsent: 1/)
  assert.equal(restoredListing.review.enabled, false, 'restored metadata is historical until fresh human review')
  assert.equal(restoredListing.review.metadata.addresses[0].streetAddress, '100 Synthetic Street')
  const restoredListingPage = await dst.send('/jobs/' + listingPost.slug)
  assert.equal(restoredListingPage.status, 200)
  assert.ok(restoredListingPage.text.includes(brand.intro))
  assert.deepEqual(structuredListings(restoredListingPage.text), [])
  for (const [board, urlTag, source] of [['linkedin', 'applyUrl', 'LinkedIn'], ['indeed', 'url', 'Indeed']]) {
    const response = await dst.send(`/jobs/feeds/${board}.xml`)
    assert.equal(response.status, 200)
    const doc = new DOMParser().parseFromString(response.text, 'application/xml')
    const applyUrl = new URL(doc.getElementsByTagName(urlTag)[0].textContent)
    assert.equal(applyUrl.origin, dst.origin, 'a restored feed links to its current installation')
    assert.equal(applyUrl.pathname, `/jobs/${listingPost.slug}`)
    assert.equal(applyUrl.searchParams.get('source'), source)
    assert.equal((await dst.send(applyUrl.pathname + applyUrl.search)).status, 200)
  }
  assert.equal((await dst.db.prepare('SELECT COUNT(*) AS n FROM l_app_credentials').first()).n, 0)
  assert.equal((await dst.send('/api/integrations/v1/applications', undefined, '', { authorization: 'Bearer ' + appToken })).status, 401)
  assert.deepEqual((await dst.send('/api/lodge/integrations', undefined, owner)).value.credentials, [])
  const restoredWebhook = (await dst.send('/api/lodge/integrations', undefined, owner)).value.webhooks.find(x => x.id === webhookId)
  assert.ok(restoredWebhook.revokedAt, 'restoring a subscription does not restore delivery authority')
  assert.equal(restoredWebhook.active, false)
  assert.deepEqual(restoredWebhook.deliveries, [delivered])
  assert.equal((await dst.send('/api/lodge/integrations/webhooks/' + webhookId + '/events/' + delivered.event + '/replay', {}, owner)).status, 409)
  for (const path of [signing.original.path, signing.original.copyPath, signing.revised.path, signing.revised.copyPath, signing.pending.path]) {
   assert.equal((await dst.send(path)).status, 404, 'signing and copy links are local to the source installation')
  }
  for (const old of signing.signed) {
   const saved = (await dst.state(owner)).offers.find(o => o.id === old.id)
   assert.deepEqual({ status: saved.status, startDate: saved.startDate, replaces: saved.replaces, supersededBy: saved.supersededBy, signature: saved.signature },
    { status: old.status, startDate: old.startDate, replaces: old.replaces, supersededBy: old.supersededBy, signature: old.signature })
   const sig = saved.signature
   for (const [id, digest] of [[sig.document, sig.sha256], [sig.certificate, sig.certificateSha256]]) {
    const response = await dst.mf.dispatchFetch(dst.origin + '/api/lodge/download/document/' + id, { headers: { cookie: owner, origin: dst.origin } })
    assert.equal(response.status, 200)
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), digest)
   }
  }
  const restoredHandoff = await dst.send('/api/lodge/download/handoff/' + signing.initial.id, undefined, owner)
  assert.equal(restoredHandoff.status, 200)
  assert.equal(restoredHandoff.value.startDate, signing.replacement.startDate)
  assert.equal((await dst.send('/api/lodge/download/handoff/' + signing.draft.id, undefined, owner)).status, 409)
  const reissued = await dst.command('reference-link', { application: referenceApp, referee: pendingReferee.id }, owner)
  assert.equal((await dst.send(reissued.path)).status, 200)
  const restoredFlow = await dst.send(applicantFlow, undefined, owner)
  assert.equal(restoredFlow.status, 200, restoredFlow.text)
  assert.deepEqual(restoredFlow.value, sourceFlow.value, 'the complete restricted report survives restore')
  assert.deepEqual((await dst.state(owner)).restricted.find(row => row.id === sourceIdentification.id), sourceIdentification)
  assert.match(restoredListingPage.text, /Synthetic current questionnaire/, 'the published version also survives restore')
  const download = await dst.send('/api/lodge/download/document/' + doc.id, undefined, owner)
  assert.equal(download.status, 200)
  assert.equal(download.text, 'ORIGINAL-ARCHIVE-DOCUMENT')
  assert.equal(createHash('sha256').update(download.text).digest('hex'), doc.sha256)
  assert.equal((await dst.send('/api/lodge/agency/file/' + pendingFile.id, undefined, owner)).text, 'AGENCY-FROZEN-ORIGINAL')
  assert.equal((await dst.send('/api/lodge/download/document/' + accepted.files[0].id, undefined, owner)).text, 'AGENCY-FROZEN-ORIGINAL')
  const restoredScreening = await dst.state(owner)
  const restoredSubmissions = restoredScreening.agencies.find(a => a.id === agency.id).submissions
  assert.deepEqual(restoredSubmissions.find(s => s.id === pending.id).answers, pendingSubmission.answers)
  assert.deepEqual(restoredSubmissions.find(s => s.id === accepted.id).answers, accepted.answers)
  assert.deepEqual(restoredScreening.applications.find(a => a.id === accepted.application).answers, accepted.answers)
  assert.deepEqual(restoredScreening.ruleMatches.find(m => m.application === accepted.application), agencyRuleMatch)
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
