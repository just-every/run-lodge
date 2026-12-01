import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { businessHarness } from './harness.mjs'
import { applicationEmailFixture, form } from './application-email-flow.mjs'

export const updateAddress = n => ['synthetic-lodge-update-' + n, 'example.test'].join('@')
export const updateStatusText = { name: 'Synthetic Lodge status update', language: 'en', purpose: 'other', subject: 'Update on {job_title}', body: 'Hello {candidate_name}, your application is still under review. — {business_name}', reviewed: true }
export const updateRejectionText = { name: 'Synthetic Lodge recorded rejection', language: 'en', purpose: 'rejection', subject: 'Your {job_title} application', body: 'Hello {candidate_name}, we have decided not to progress your application. — {business_name}', reviewed: true }

export async function candidateUpdateJob(run, ownerEmail, manager = ownerEmail, suffix = '') {
  let job = await run('vacancy', { title: 'Synthetic Lodge response windows' + suffix, location: 'Denver, CO', manager, headcount: 3, compensation: { currency: 'USD', min: 6000000, max: 8000000, period: 'year' } })
  job = await run('vacancy-stages', { id: job.id, stages: [...job.stages.slice(0, 3), { name: 'Debrief' }, job.stages[3]] })
  await run('rubric', { id: job.id, criteria: [{ name: 'Safety', description: 'Describes safe work' }] })
  await run('interview-plan', { id: job.id, plan: [{ name: 'Work review', stageName: 'Interview', durationMinutes: 60 }] })
  const approval = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
  await run('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Reviewed headcount' })
  job = await run('publish', { id: job.id })
  const status = await run('message-template', { ...updateStatusText, vacancy: job.id })
  const rejection = await run('message-template', { ...updateRejectionText, vacancy: job.id })
  const scheduled = await run('rejection-template', updateRejectionText)
  return { job, status, rejection, scheduled }
}
export const updateProposal = (row, approver) => ({ workflow: 'candidate-update', application: row.application, sources: row.sources, subject: row.subject, body: row.body, approver })

async function checkWeeklyResponses() {
  const clock = '2026-10-26T12:00:00.000Z'
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const h = await applicationEmailFixture({
    clock, bindings: { APPLICATION_EMAIL_SENDGRID_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
  })
  try {
    const { job, command: run, send, state } = h
    const ownerEmail = (await state()).actor.email
    const recruiterEmail = updateAddress('weekly-recruiter')
    const recruiter = await h.member(recruiterEmail, ['manager'])
    const agent = await h.member(updateAddress('weekly-agent'), [], 'Weekly update agent', { agent: true, actsFor: recruiterEmail })
    await run('hiring-team', { id: job.id, recruiters: [recruiterEmail] })
    const status = await run('message-template', { ...updateStatusText, vacancy: job.id })
    const rejection = await run('message-template', { ...updateRejectionText, vacancy: job.id })
    const configure = (vacancy, statusTemplate, rejectionTemplate) => run('candidate-update-policy', { vacancy, businessDays: 1, timeZone: 'America/New_York', statusTemplate, rejectionTemplate })
    await configure(job.id, status.id, rejection.id)
    const other = await candidateUpdateJob(run, ownerEmail, ownerEmail, ' outside scope')
    await configure(other.job.id, other.status.id, other.rejection.id)
    const outside = await run('candidate', { name: 'Outside response job', email: updateAddress('weekly-outside'), source: 'Direct', consentBasis: 'manual', vacancy: other.job.id })
    const draft = await run('candidate', { name: 'Waiting on a draft', email: updateAddress('weekly-draft'), source: 'Direct', consentBasis: 'manual', vacancy: job.id })
    const optedEmail = updateAddress('weekly-opted')
    const opted = await h.submit(h.en, { name: 'Opted out of response updates', email: optedEmail })
    const optedAccount = await h.member(optedEmail, ['interviewer'])
    assert.equal((await send('/candidate/receipts/' + opted.code + '/account/preferences', form({ preference: 'none' }), optedAccount)).status, 303)
    const delivered = await h.submit(h.en, { name: 'Verified response', email: updateAddress('weekly-delivered') })
    const handed = await h.submit(h.en, { name: 'Delivery unknown', email: updateAddress('weekly-handed') })
    const stage = job.stages[1].id
    await h.review('en', { kind: 'status', stage, subject: 'Your application update', body: 'Thank you {{candidateName}}. We are reviewing your application.' })
    await h.policy(false, [stage])
    for (const applicant of [delivered, handed]) await run('move', { application: applicant.application, to: stage, reason: 'Human reviewed the application' })
    const mail = (await state()).applicationEmails.find(m => m.application === delivered.application)
    assert.equal(mail.status, 'handed')
    const report = async (cookie = recruiter) => {
      const result = await send('/api/lodge/candidate-updates', undefined, cookie)
      assert.equal(result.status, 200, result.text)
      return result.value
    }
    const afterDeadline = '2026-10-27T12:00:00.000Z'
    await h.setTime(afterDeadline)
    const draftRow = (await report(agent)).cases.find(row => row.application === draft.application.id)
    assert.ok(draftRow.overdue)
    const proposal = await run('propose', updateProposal(draftRow, recruiterEmail), agent)
    await run('decide-proposal', { id: proposal.id, decision: 'accepted', reason: 'Exact text reviewed for an unsent draft' }, recruiter)
    assert.deepEqual((await report()).weekly[0].counts, { keptInformed: 0, overdue: 3, pending: 1, unknown: 2 }, 'provider handoff does not count as verified delivery')

    const stamp = String(Date.parse(afterDeadline) / 1000)
    const events = [{ event: 'delivered', sg_event_id: 'synthetic-lodge-weekly-response', sg_message_id: mail.providerMessageId, timestamp: Number(stamp) }]
    const headers = { 'x-twilio-email-event-webhook-timestamp': stamp, 'x-twilio-email-event-webhook-signature': sign('sha256', Buffer.from(stamp + JSON.stringify(events)), privateKey).toString('base64') }
    assert.equal((await send('/api/lodge/application-emails/events', events, '', { ...headers, 'x-twilio-email-event-webhook-signature': 'invalid' })).status, 403)
    assert.equal((await report()).weekly[0].counts.keptInformed, 0)
    assert.equal((await send('/api/lodge/application-emails/events', events, '', headers)).status, 200)
    const { weekly } = await report()
    assert.deepEqual(weekly.map(r => r.vacancy), [job.id])
    const [week] = weekly
    assert.deepEqual([week.from, week.to, week.asOf], ['2026-10-21', '2026-10-27', afterDeadline])
    assert.deepEqual(week.counts, { keptInformed: 1, overdue: 2, pending: 1, unknown: 1 })
    assert.deepEqual(week.overdue.map(r => [r.application, r.outcome, r.dueAt, r.link]).sort(), [
      [draft.application.id, 'pending', afterDeadline, '/app?application=' + draft.application.id],
      [handed.application, 'unknown', afterDeadline, '/app?application=' + handed.application],
    ].sort())
    const recruiterWorkspace = await state(recruiter)
    assert.deepEqual(recruiterWorkspace.candidateUpdates.weekly, weekly)
    assert.ok(week.overdue.every(r => recruiterWorkspace.applications.some(app => app.id === r.application)))
    assert.ok(!JSON.stringify(weekly).includes(opted.application))
    assert.ok(!JSON.stringify(weekly).includes(outside.application.id))
    assert.ok((await report(h.owner)).weekly.find(r => r.vacancy === other.job.id).overdue.some(r => r.application === outside.application.id))

    await h.setTime('2026-11-03T12:00:00.000Z')
    const laterRecruiter = await h.signIn(recruiterEmail)
    const [later] = (await report(laterRecruiter)).weekly
    assert.equal(later.from, '2026-10-28')
    assert.deepEqual(later.counts, { keptInformed: 0, overdue: 2, pending: 1, unknown: 1 }, 'older verified receipts still resolve their window and outstanding windows carry forward')
    await run('hiring-team', { id: job.id, recruiters: [] }, await h.signIn(ownerEmail))
    assert.deepEqual((await report(laterRecruiter)).weekly, [], 'removing job access hides all counts and links')
  } finally { await h.close() }
}

/** One native recruiting journey exercises response promises, external proposals and safe human review. */
export async function checkCandidateUpdates() {
  let outbound = 0
  const h = await businessHarness({ clock: '2037-10-30T14:00:00.000Z', outboundService: () => { outbound++; return new Response('unexpected outbound', { status: 502 }) } })
  try {
    const { command: run, send, state } = h
    const ownerEmail = (await state()).actor.email, managerEmail = updateAddress('manager'), reviewerEmail = updateAddress('reviewer'), agentEmail = updateAddress('agent')
    const manager = await h.member(managerEmail, ['manager'], 'Synthetic Lodge principal')
    const reviewer = await h.member(reviewerEmail, ['manager'], 'Synthetic Lodge reviewer')
    const agent = await h.member(agentEmail, [], 'Synthetic Lodge external agent', { agent: true, actsFor: managerEmail })
    await h.setTime('2037-03-06T15:00:00.000Z')
    const { job, status, rejection, scheduled } = await candidateUpdateJob(run, ownerEmail, managerEmail)
    await run('hiring-team', { id: job.id, recruiters: [reviewerEmail] })
    let policy = await run('candidate-update-policy', { vacancy: job.id, businessDays: 1, timeZone: 'America/New_York', statusTemplate: status.id, rejectionTemplate: rejection.id })
    const add = async n => run('candidate', { name: 'Synthetic Lodge update ' + n, email: updateAddress(n), source: 'Direct', consentBasis: 'manual', vacancy: job.id })
    const active = await add(1), rejected = await add(2)
    const debrief = job.stages.find(s => /debrief/i.test(s.name)) ?? job.stages[2]
    await run('move', { application: active.application.id, to: debrief.id, reason: 'Human moved to debrief' })
    await run('move', { application: rejected.application.id, to: 'rejected', closeReason: 'skills', reason: 'Human recorded disposition', send: 'now', template: scheduled.id })
    // Candidate opt-out is recorded through the real native account preferences door.
    const f = new FormData()
    for (const [k, v] of Object.entries({ name: 'Synthetic Lodge opted out', email: updateAddress('opted'), noticeVersion: '1', consent: 'yes' })) f.set(k, v)
    const applied = await send('/jobs/' + job.slug, f)
    assert.equal(applied.status, 200, applied.text)
    const code = applied.text.match(/LDG-[A-F0-9]{8}/)[0]
    const optedAccount = await h.member(updateAddress('opted'), ['interviewer'], 'Synthetic Lodge opted account')
    const pref = new FormData(); pref.set('preference', 'none')
    assert.equal((await send('/candidate/receipts/' + code + '/account/preferences', pref, optedAccount)).status, 303)
    const evidence = async (cookie = agent) => {
      const response = await send('/api/lodge/candidate-updates', undefined, cookie)
      assert.equal(response.status, 200, response.text)
      return response.value
    }
    let rows = (await evidence()).cases
    assert.deepEqual(rows.map(r => [r.application, r.overdue]).sort(), [[active.application.id, false], [rejected.application.id, false]].sort())
    assert.ok(rows.every(r => r.dueAt === '2037-03-09T14:00:00.000Z'), 'Friday 10 a.m. becomes Monday 10 a.m. EDT, across the spring DST change')
    await h.setTime('2037-03-09T13:59:59.999Z')
    assert.ok((await evidence()).cases.every(r => !r.overdue))
    await h.setTime('2037-03-09T14:00:00.000Z')
    rows = (await evidence()).cases
    assert.ok(rows.every(r => r.overdue && r.mailbox === 'unknown' && r.delivery === 'unverified' && r.sent === false && r.complete === false))
    assert.deepEqual(rows.map(r => r.kind).sort(), ['recorded-rejection', 'status-update'])
    const mailBefore = (await h.db.prepare('SELECT COUNT(*) AS n FROM rer_mail_development_outbox').first()).n, callsBefore = outbound
    const before = (await state()).applications.map(a => [a.id, a.stage, a.status])
    const row = rows.find(r => r.application === active.application.id), body = updateProposal(row, reviewerEmail)
    assert.equal((await send('/api/lodge/command/propose', { ...body, body: 'A made-up rejection reason' }, agent)).status, 409)
    assert.equal((await send('/api/lodge/command/propose', { ...body, sources: row.sources.slice(1) }, agent)).status, 409)
    assert.equal((await send('/api/lodge/command/propose', body, manager)).status, 403)
    const concurrent = await Promise.all([send('/api/lodge/command/propose', body, agent), send('/api/lodge/command/propose', body, agent)])
    assert.ok(concurrent.some(r => r.status === 200)); assert.ok(concurrent.every(r => [200, 409].includes(r.status)))
    const packet = concurrent.find(r => r.status === 200).value
    assert.equal((await state()).proposals.filter(p => p.workflow === 'candidate-update').length, 1)
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: packet.id, decision: 'accepted', reason: 'Not the named reviewer' }, manager)).status, 403)
    const decision = { id: packet.id, decision: 'accepted', reason: 'Reviewed exact language and current evidence' }
    const decisions = await Promise.all([send('/api/lodge/command/decide-proposal', decision, reviewer), send('/api/lodge/command/decide-proposal', decision, reviewer)])
    assert.ok(decisions.some(r => r.status === 200)); assert.ok(decisions.every(r => [200, 409].includes(r.status)))
    const accepted = decisions.find(r => r.status === 200).value
    await h.restart(); await h.setTime('2037-03-09T14:00:00.000Z')
    assert.equal((await run('propose', body, agent)).id, packet.id)
    assert.deepEqual((await run('decide-proposal', decision, reviewer)).results, accepted.results)
    let draft = (await state(reviewer)).messages.find(m => m.id === accepted.results[0])
    assert.equal((await state()).messages.length, 1)
    assert.equal((await send('/api/lodge/download/message/' + draft.id, undefined, reviewer)).status, 409)
    const approval = await run('request-message-approval', { id: draft.id, approver: ownerEmail }, reviewer)
    await run('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Exact text reviewed' })
    const eml = await send('/api/lodge/download/message/' + draft.id, undefined, reviewer)
    assert.equal(eml.status, 200); assert.match(eml.text, /X-Unsent: 1/)
    draft = (await state()).messages.find(m => m.id === draft.id)
    assert.deepEqual([draft.sent, draft.delivery, draft.complete, draft.downloads.length], [false, 'unverified', false, 1])
    const rejectionRow = rows.find(r => r.application === rejected.application.id)
    const rejectPacket = await run('propose', updateProposal(rejectionRow, reviewerEmail), agent)
    await run('decide-proposal', { id: rejectPacket.id, decision: 'accepted', reason: 'Uses only the recorded human disposition' }, reviewer)
    const rejectedDraft = (await state()).messages.find(m => m.application === rejected.application.id)
    assert.deepEqual([rejectedDraft.subject, rejectedDraft.body], [rejectionRow.subject, rejectionRow.body])
    assert.equal((await state()).rejectionEmails.find(m => m.id === rejectionRow.rejectionEmail).state, 'due-not-sent')
    assert.deepEqual((await state()).applications.map(a => [a.id, a.stage, a.status]), before, 'proposal, approval and EML never change stages or dispositions')
    // Changed template language review invalidates a packet and any retained update draft.
    const fresh = await add(4)
    await h.setTime('2037-03-10T14:00:00.000Z')
    let freshRow = (await evidence()).cases.find(r => r.application === fresh.application.id)
    const stalePacket = await run('propose', updateProposal(freshRow, reviewerEmail), agent)
    await run('message-template', { ...updateStatusText, id: status.id, vacancy: job.id, version: 1, body: 'A newly reviewed update for {candidate_name}' })
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: stalePacket.id, decision: 'accepted', reason: 'Stale' }, reviewer)).status, 409)
    assert.equal((await send('/api/lodge/download/message/' + draft.id, undefined, reviewer)).status, 409)
    freshRow = (await evidence()).cases.find(r => r.application === fresh.application.id)
    const revokedPacket = await run('propose', updateProposal(freshRow, reviewerEmail), agent)
    const limited = await run('permission-level', { name: 'Synthetic Lodge no contact', permissions: ['settings'] })
    await run('job-levels', { id: job.id, members: { [managerEmail]: limited.id } })
    assert.equal((await state()).proposals.some(p => p.id === revokedPacket.id), false, 'lost principal access hides the whole packet even from the owner')
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: revokedPacket.id, decision: 'accepted', reason: 'Revoked principal' }, reviewer)).status, 404)
    await run('job-levels', { id: job.id, members: { [reviewerEmail]: limited.id } })
    assert.equal((await state()).messages.some(m => m.candidateUpdate), false, 'lost reviewer access hides every retained narrative and draft')
    assert.equal((await state()).approvals.some(a => a.subjectId === draft.id), false)
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: revokedPacket.id, decision: 'accepted', reason: 'Revoked reviewer' }, reviewer)).status, 404)
    await run('job-levels', { id: job.id, members: {} })
    await run('move', { application: fresh.application.id, to: job.stages[1].id, reason: 'Human changed the native stage evidence' })
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: revokedPacket.id, decision: 'accepted', reason: 'Stale native event' }, reviewer)).status, 409)
    const held = await run('hold', { candidate: fresh.candidate.id, reason: 'Legal hold' })
    assert.equal((await evidence()).cases.some(r => r.application === fresh.application.id), false)
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: revokedPacket.id, decision: 'accepted', reason: 'Held' }, reviewer)).status, 404)
    await run('release-hold', { id: held.id, reason: 'Released' })
    await run('move', { application: fresh.application.id, to: 'withdrawn', closeReason: 'pay', reason: 'Candidate withdrew' })
    assert.equal((await send('/api/lodge/delete-candidate', { candidate: fresh.candidate.id, confirm: fresh.candidate.name, reason: 'Erasure requested' }, h.owner)).status, 200)
    assert.equal((await send('/api/lodge/command/propose', updateProposal(freshRow, reviewerEmail), agent)).status, 404)
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM l_records WHERE kind='proposal' AND id=?").bind(revokedPacket.id).first()).n, 0)
    assert.equal((await state()).messages.some(m => m.application === fresh.application.id), false)
    // A scheduled interview end supplies a later native anchor without asserting actual attendance.
    await h.setTime('2037-10-30T14:00:00.000Z')
    const autumn = await add(5)
    const iv = await run('interview', { application: autumn.application.id, planItem: job.plan[0].id, participants: [ownerEmail], slots: ['2037-10-30T15:00:00.000Z'], durationMinutes: 60 })
    await run('schedule', { interview: iv.id, slot: 0 })
    await h.setTime('2037-10-30T16:00:00.000Z')
    const autumnRow = (await evidence()).cases.find(r => r.application === autumn.application.id)
    assert.equal(autumnRow.anchor.kind, 'interview')
    assert.equal(autumnRow.dueAt, '2037-11-02T17:00:00.000Z', 'Friday noon becomes Monday noon EST across autumn DST')
    await h.setTime('2037-11-02T16:59:59.999Z'); assert.equal((await evidence()).cases.find(r => r.application === autumn.application.id).overdue, false)
    await h.setTime('2037-11-02T17:00:00.000Z'); assert.equal((await evidence()).cases.find(r => r.application === autumn.application.id).overdue, true)
    assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM rer_mail_development_outbox').first()).n, mailBefore, 'native window evidence, draft reviews and EML enqueue no mail')
    // An already permitted window is removed immediately on hire; no additional send or stage command is inferred.
    const currentJob = (await state()).vacancies.find(v => v.id === job.id)
    const offer = await run('offer', { application: autumn.application.id, opening: currentJob.openings[0].id, startDate: '2038-01-01', salary: { currency: 'USD', amount: 7000000, period: 'year' } })
    const offerApproval = await run('request-offer-approval', { id: offer.id, approver: ownerEmail })
    await run('decide-approval', { id: offerApproval.id, version: offerApproval.version, decision: 'approved', reason: 'Human reviewed terms' })
    await run('offer-outcome', { id: offer.id, outcome: 'accepted', reason: 'Human recorded acceptance' })
    assert.equal((await evidence()).cases.some(r => r.application === autumn.application.id), false, 'hires cannot enter candidate updates')
    const optedState = await state(), optedApp = optedState.applications.find(a => a.id === optedState.receipts.find(r => r.id === code).application)
    assert.equal(outbound, callsBefore, 'drafts and human-approved unsent downloads make zero outbound provider calls')
    const currentOptedAccount = await h.signIn(updateAddress('opted'))
    const permit = new FormData(); permit.set('preference', 'email')
    assert.equal((await send('/candidate/receipts/' + code + '/account/preferences', permit, currentOptedAccount)).status, 303)
    const contactRow = (await evidence()).cases.find(r => r.application === optedApp.id)
    const contactPacket = await run('propose', updateProposal(contactRow, reviewerEmail), agent)
    const stop = new FormData(); stop.set('preference', 'none')
    assert.equal((await send('/candidate/receipts/' + code + '/account/preferences', stop, currentOptedAccount)).status, 303)
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: contactPacket.id, decision: 'accepted', reason: 'Contact permission changed' }, reviewer)).status, 404)
    assert.equal((await state()).proposals.some(p => p.id === contactPacket.id), false)
    await run('move', { application: optedApp.id, to: 'withdrawn', closeReason: 'pay', reason: 'Human recorded withdrawal' })
    assert.equal((await evidence()).cases.some(r => r.application === optedApp.id), false)
    // Erasure removes an accepted proposal and its actual unsent draft, not just an empty preview.
    const rejectionMessageId = rejectedDraft.id
    assert.equal((await send('/api/lodge/delete-candidate', { candidate: rejected.candidate.id, confirm: rejected.candidate.name, reason: 'Authorized candidate erasure' }, h.owner)).status, 200)
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM l_records WHERE kind='message' AND id=?").bind(rejectionMessageId).first()).n, 0)
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM l_records WHERE kind='proposal' AND id=?").bind(rejectPacket.id).first()).n, 0)
    assert.equal((await send('/api/lodge/command/decide-proposal', { id: rejectPacket.id, decision: 'accepted', reason: 'Replayed erased capture' }, reviewer)).status, 404)
    assert.equal((await send('/api/lodge/command/propose', updateProposal(rejectionRow, reviewerEmail), agent)).status, 404)
    assert.equal(outbound, callsBefore, 'zero outbound provider calls')
    await run('member', { email: agentEmail, name: 'Synthetic Lodge external agent', roles: [], agent: true, actsFor: managerEmail, active: false })
    assert.equal((await send('/api/lodge/candidate-updates', undefined, agent)).status, 403, 'revoked agent session loses evidence access')
    void policy
  } finally { await h.close() }
  await checkWeeklyResponses()
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { await checkCandidateUpdates(); console.log('COORD-005 native candidate update journey passed') }
