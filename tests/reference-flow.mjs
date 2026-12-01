import assert from 'node:assert/strict'
import { hiringScenario } from './hiring-fixture.mjs'
import { candidateSession, form } from './take-home-flow.mjs'

export async function checkReferences({ h, cmd, state, send, owner, manager, ivy, ian, openJob }) {
  const job = await openJob('Reference call supervisor')
  const { application: app, candidate } = await cmd('candidate', { name: 'Synthetic Lodge Reference', email: 'synthetic-lodge-reference@example.test', source: 'Direct', consentBasis: 'manual', vacancy: job.id }, manager)
  const stageBefore = (await state()).applications.find(x => x.id === app.id)
  const historyBefore = structuredClone(stageBefore.history)
  const configure = body => send('/api/lodge/command/reference-questionnaire', { application: app.id, ...body }, manager)
  for (const question of ['What is their age?', 'Is the candidate male or female?', 'What year were they born?', 'Do they have kids?', 'What is their date of birth?', 'What is their year of birth?', 'What is their DOB?', 'What is their gender identity?', 'Are they married?', 'What is their family status?', 'Describe their religion', 'What is their race?', 'What is their ethnic background?', 'What is their national origin?', 'What is their citizenship?', 'Are they pregnant?', 'Do they have a disability?', 'Do they have genetic conditions?', 'Are they a veteran?', 'What is their skin color?', 'What is their ancestry?', 'What is their creed?']) {
    const denied = await configure({ version: 0, questions: [question], roles: ['owner', 'manager'] })
    assert.equal(denied.status, 400, question)
    assert.match(denied.value.error, /protected traits/)
  }
  assert.equal((await send('/api/lodge/command/reference-questionnaire', { application: app.id, version: 0, questions: ['Describe their work'], roles: ['owner'] }, ivy)).status, 404)
  assert.equal((await configure({ version: 0, questions: ['Describe their work', 'Would you work together again?'], roles: ['owner', 'manager', 'interviewer'] })).status, 200)
  // CT authority: both delegated job roles configure through the command door.
  const recruiter = await h.member('synthetic-lodge-recruiter@example.test', ['manager'])
  const coordinator = await h.member('synthetic-lodge-coordinator@example.test', ['manager'])
  await cmd('hiring-team', { id: job.id, recruiters: ['synthetic-lodge-recruiter@example.test'], coordinators: ['synthetic-lodge-coordinator@example.test'] })
  for (const [cookie, email] of [[recruiter, 'synthetic-lodge-recruiter@example.test'], [coordinator, 'synthetic-lodge-coordinator@example.test']]) {
    for (const [permissions, message] of [[['contact'], 'CT configuration requires settings'], [['settings'], 'CT configuration requires contact']]) {
      const level = await cmd('permission-level', { name: message + email, permissions })
      await cmd('job-levels', { id: job.id, members: { [email]: level.id } })
      const before = (await state()).references.questionnaires
      assert.equal((await send('/api/lodge/command/reference-questionnaire', { application: app.id, version: 1, questions: ['Describe safe work'], roles: ['owner', 'manager', 'interviewer'] }, cookie)).status, 403, message)
      assert.deepEqual((await state()).references.questionnaires, before, 'CT configuration refusal preserves records')
    }
    await cmd('job-levels', { id: job.id, members: {} })
    const version = (await state()).references.questionnaires.find(q => q.application === app.id).versions.length
    assert.equal((await send('/api/lodge/command/reference-questionnaire', { application: app.id, version, questions: ['Describe their work', 'Would you work together again?'], roles: ['owner', 'manager', 'interviewer'] }, cookie)).status, 200, 'CT delegated configuration succeeds')
    const saved = (await state()).references.questionnaires.find(q => q.application === app.id)
    assert.deepEqual(saved.versions.map(q => q.version), cookie === recruiter ? [1, 2] : [1, 2, 3], 'CT delegated configuration persists each new version')
    assert.equal(saved.versions.at(-1).by, email, 'CT delegated configuration records its human author')
    assert.deepEqual(saved.versions.at(-1).questions.map(q => q.text), ['Describe their work', 'Would you work together again?'], 'CT delegated configuration stores its questions')
    assert.deepEqual(saved.versions.at(-1).roles, ['owner', 'manager', 'interviewer'], 'CT delegated configuration stores selected readers')
  }
  const initialVersion = (await state()).references.questionnaires.find(q => q.application === app.id).versions.length
  const q1 = (await state(manager)).references.questionnaires.find(q => q.application === app.id).versions.at(-1)
  const task = await cmd('task', { kind: 'task', purpose: 'call-references', application: app.id, note: 'Call former supervisor', owner: 'morgan@example.test', due: '2026-12-03' }, manager)
  assert.deepEqual([task.application, task.purpose, task.owner], [app.id, 'call-references', 'morgan@example.test'])
  assert.equal((await send('/api/lodge/command/task', { kind: 'task', purpose: 'call-references', note: 'Unlinked', due: '2026-12-03' }, manager)).status, 400)
  const input = { task: task.id, version: 0, questionnaireVersion: initialVersion, refereeName: 'Synthetic Lodge Referee', relationship: 'Former supervisor', source: 'Phone call to employer-provided number; caller notes retained here', consent: 'Referee agreed verbally to record this work reference', consentConfirmed: true, answers: { [q1.questions[0].id]: 'Led the safety briefing every shift', [q1.questions[1].id]: 'Yes, on the same crew' } }
  const record = (body = input, cookie = manager) => send('/api/lodge/command/reference-record', body, cookie)
  assert.equal((await record({ ...input, consentConfirmed: false })).status, 400, 'CT required consent confirmation')
  assert.equal((await record({ ...input, consent: '' })).status, 400, 'CT required consent evidence')
  assert.equal((await record({ ...input, source: '' })).status, 400, 'CT required call source')
  assert.deepEqual((await state()).references.records, [], 'CT missing evidence creates no record')
  assert.equal((await record({ ...input, answers: {} })).status, 400)
  assert.equal((await record(input, owner)).status, 403, 'even an authorized reader must be the assigned caller')
  const first = await record()
  assert.equal(first.status, 200, JSON.stringify(first.value))
  assert.equal((await state()).applications.find(a => a.id === app.id).stage, stageBefore.stage, 'CT recording never changes stage')
  assert.deepEqual(first.value.versions[0].answers.map(a => [a.text, a.answer]), [['Describe their work', 'Led the safety briefing every shift'], ['Would you work together again?', 'Yes, on the same crew']])
  assert.deepEqual([first.value.versions[0].method, first.value.versions[0].referee.name, first.value.versions[0].consent, first.value.versions[0].source], ['manually-recorded', input.refereeName, input.consent, input.source])
  assert.deepEqual([first.value.versions[0].by, first.value.versions[0].questionnaireVersion], ['morgan@example.test', initialVersion], 'CT recorder and questionnaire provenance')
  const secret = input.refereeName
  let exportSequence = 0
  const readDoors = async (cookie, allowed, message) => {
    const view = await state(cookie)
    assert.deepEqual(view.references.records.filter(r => r.application === app.id).map(r => r.id), allowed ? [task.id] : [], message + ' state')
    const download = await send(exportPath, undefined, cookie)
    assert.equal(download.status, allowed ? 200 : 404, message + ' download')
    if (allowed) assert.equal(download.value.records[0].versions[0].referee.name, secret, message + ' exact answer')
    const history = await send('/api/lodge/download/vacancy/' + job.id, undefined, cookie)
    assert.equal(history.text.includes(secret), allowed && history.status === 200, message + ' vacancy export')
    const access = await send('/api/lodge/download/candidate/' + candidate.id, undefined, cookie)
    assert.equal(access.text.includes(secret), allowed && access.status === 200, message + ' candidate export')
    const action = { kind: 'export' }
    const preview = await send('/api/lodge/command/bulk-preview', { items: [app.id], action }, cookie)
    if (preview.status === 200) {
      const bulk = await send('/api/lodge/command/bulk-apply', { batch: 'synthetic-lodge-reference-' + (++exportSequence), items: [app.id], action, previewed: { [app.id]: preview.value.items[0].seen } }, cookie)
      assert.equal(bulk.text.includes(secret), allowed && bulk.status === 200 && bulk.value.applied === 1, message + ' bulk export')
    } else assert.equal(preview.status, 403, message + ' agent mutation refusal')
    const search = await send('/api/lodge/search?q=' + encodeURIComponent(secret), undefined, cookie)
    assert.equal(search.text.includes(secret), false, message + ' search never indexes reference answers')
  }
  const exportPath = '/api/lodge/download/references/' + app.id
  await readDoors(manager, true, 'CT selected human reader')
  await readDoors(ian, false, 'CT unrelated member')
  const agent = await h.member('synthetic-lodge-reference-agent@example.test', [], 'Synthetic reference agent', { agent: true, actsFor: 'morgan@example.test' })
  assert.equal((await send('/api/lodge/command/reference-questionnaire', { application: app.id, version: initialVersion, questions: ['Describe safe work'], roles: ['owner'] }, agent)).status, 403, 'CT only humans configure references')
  await readDoors(agent, false, 'CT agent context')
  await cmd('blind-review', { id: job.id, enabled: true, stages: [app.stage], revealStage: job.stages[2].id }, manager)
  await readDoors(manager, false, 'CT blind context')
  await cmd('blind-review', { id: job.id, enabled: false }, manager)
  assert.equal((await record()).status, 409, 'stale edits cannot overwrite answers')
  for (const who of [ivy, ian]) {
    assert.deepEqual((await state(who)).references.records, [])
    assert.equal((await send(exportPath, undefined, who)).status, 404)
    assert.equal((await record(input, who)).status, 404)
  }
  // A selected and assigned interviewer still needs the current contact permission.
  await cmd('assign-reviewers', { application: app.id, reviewers: ['ivy@example.test'] }, manager)
  assert.equal((await send(exportPath, undefined, ivy)).status, 404)
  const level = await cmd('permission-level', { name: 'Reference reader', permissions: ['contact', 'export', 'settings'] })
  await cmd('hiring-team', { id: job.id, interviewers: ['ivy@example.test'] })
  await cmd('job-levels', { id: job.id, roles: { interviewers: level.id } })
  await readDoors(ivy, true, 'CT selected assigned contact reader')
  assert.equal((await send('/api/lodge/command/reference-questionnaire', { application: app.id, version: initialVersion, questions: ['Describe safe work'], roles: ['owner'] }, ivy)).status, 403, 'CT configuration requires job management beyond task and permissions')
  const assignedTask = await cmd('task', { kind: 'task', purpose: 'call-references', application: app.id, note: 'Assigned reader is not a manager', owner: 'ivy@example.test', due: '2026-12-03' }, manager)
  assert.equal((await record({ ...input, task: assignedTask.id }, ivy)).status, 403, 'CT task assignment alone cannot record')
  await cmd('complete-task', { id: assignedTask.id }, manager)
  await cmd('job-levels', { id: job.id, roles: { interviewers: 'lodge-interviewer' } })
  await readDoors(ivy, false, 'CT current contact permission revoked')
  await cmd('job-levels', { id: job.id, roles: { interviewers: level.id } })
  await cmd('assign-reviewers', { application: app.id, reviewers: [] }, manager)
  await readDoors(ivy, false, 'CT current application authority revoked')
  assert.equal((await configure({ version: initialVersion, questions: ['Describe their work on a safety incident'], roles: ['owner', 'manager'] })).status, 200)
  const q = (await state(manager)).references.questionnaires.find(q => q.application === app.id)
  assert.deepEqual(q.versions[initialVersion - 1], q1, 'CT questionnaire history preserves provenance')
  assert.equal(q.versions.length, initialVersion + 1)
  assert.equal((await record({ ...input, version: 1 })).status, 409, 'stale questionnaire is refused')
  const secondInput = { ...input, version: 1, questionnaireVersion: initialVersion + 1, answers: { [q.versions.at(-1).questions[0].id]: 'Stopped the crew and corrected the hazard' } }
  assert.equal((await record(secondInput)).status, 200)
  const exported = (await send(exportPath, undefined, manager)).value
  assert.equal(exported.records.length, 1)
  assert.equal(exported.records[0].versions.length, 2, 'CT correction preserves earlier versions')
  assert.deepEqual(exported.records[0].versions[0], first.value.versions[0])
  assert.equal(exported.records[0].versions[1].answers[0].answer, 'Stopped the crew and corrected the hazard')
  const noExport = await cmd('permission-level', { name: 'Reference caller only', permissions: ['contact', 'settings'] })
  await cmd('job-levels', { id: job.id, members: { 'morgan@example.test': noExport.id } })
  assert.equal((await send(exportPath, undefined, manager)).status, 403)
  await cmd('job-levels', { id: job.id, members: {} })
  // Employer role selection narrows existing authority, including old versions.
  assert.equal((await configure({ version: initialVersion + 1, questions: ['Describe their work'], roles: ['owner'] })).status, 200)
  await readDoors(manager, false, 'CT selected reader role revoked')
  assert.equal((await record({ ...secondInput, version: 2 }, manager)).status, 404)
  const after = (await state()).applications.find(x => x.id === app.id)
  assert.equal(after.stage, stageBefore.stage)
  assert.deepEqual(after.history, historyBefore, 'reference operations never change stage history')
  const candidateExport = await send('/api/lodge/download/candidate/' + candidate.id, undefined, owner)
  assert.equal(candidateExport.status, 200)
  assert.equal(candidateExport.value['reference-record'][0].versions.length, 2)
  assert.equal(candidateExport.value['reference-questionnaire'][0].versions.length, initialVersion + 2)
  await cmd('move', { application: app.id, to: 'withdrawn', closeReason: 'other-offer', reason: 'Reference proof complete' }, manager)
  await cmd('extend-retention', { candidate: candidate.id, until: '2000-01-01', reason: 'Employer retention review' })
  assert.ok((await state()).retention.due.some(row => row.candidate === candidate.id), 'CT expired reference candidate enters retention review')
  const hold = await cmd('hold', { candidate: candidate.id, reason: 'Reference records held for review' })
  assert.ok((await state()).retention.held.some(row => row.candidate === candidate.id))
  const deletion = { candidate: candidate.id, confirm: candidate.name, reason: 'Applicant deletion request' }
  assert.equal((await send('/api/lodge/delete-candidate', deletion, owner)).status, 409)
  assert.equal((await send(exportPath, undefined, owner)).value.records[0].versions.length, 2)
  await cmd('release-hold', { id: hold.id, reason: 'Review ended' })
  const erased = await send('/api/lodge/delete-candidate', deletion, owner)
  assert.equal(erased.status, 200, JSON.stringify(erased.value))
  assert.deepEqual([erased.value.counts['reference-record'], erased.value.counts['reference-questionnaire']], [1, 1], 'CT erasure removes both reference record kinds')
  assert.equal((await send(exportPath, undefined, owner)).status, 404)
  const rows = await h.db.prepare("SELECT kind,value FROM l_records WHERE kind IN ('reference-record','reference-questionnaire','audit','task')").all()
  assert.ok(!JSON.stringify(rows.results).includes(input.refereeName), 'erasure removes referee identity and personal audit copies')
}

export async function checkOnlineReferences(t) {
  const { h, cmd, state, send, owner, ivy, ian, openJob } = await hiringScenario(t, { clock: '2027-03-14T12:00:00.000Z' })
  const job = await openJob('Online reference supervisor')
  const recruiterEmail = 'reference-recruiter@example.test'
  const recruiter = await h.member(recruiterEmail, ['manager'])
  await cmd('hiring-team', { id: job.id, recruiters: [recruiterEmail], interviewers: ['ivy@example.test'] })
  const name = 'Lodge Finalist', email = 'lodge-finalist@example.test'
  const applied = await send('/jobs/' + job.slug, form({ name, email, noticeVersion: '1', consent: 'yes' }))
  assert.equal(applied.status, 200)
  const receipt = (await state()).receipts.find(r => r.id === /LDG-[A-F0-9]{8}/.exec(applied.text)?.[0])
  assert.ok(receipt, 'a candidate receipt was issued')
  const account = '/candidate/receipts/' + receipt.id + '/account'
  const candidate = await candidateSession(h, email), other = await candidateSession(h, 'other-finalist@example.test')
  const application = receipt.application
  const stage = job.stages.at(-1).id
  await cmd('move', { application, to: stage, reason: 'Finalist selected for references' }, recruiter)
  await cmd('assign-reviewers', { application, reviewers: ['ivy@example.test'] }, recruiter)
  const before = (await state()).applications.find(a => a.id === application)
  const questions = ['Describe their work on your team', 'What would you rely on them for?']
  await cmd('reference-questionnaire', { application, version: 0, questions, roles: ['owner', 'manager', 'interviewer'] }, recruiter)
  const request = { application, stage }
  assert.doesNotMatch((await send(account, undefined, candidate)).text, /References requested/)
  await cmd('reference-request', request, ian, 404)
  await cmd('reference-request', { ...request, stage: job.stages[0].id }, recruiter, 409)
  await cmd('reference-request', request, recruiter)
  await cmd('reference-request', request, recruiter, 409)
  assert.match((await send(account, undefined, candidate)).text, /References requested/)
  const nominate = (fields, who = candidate) => send(account + '/references', form(fields), who)
  const first = { name: 'Nominated Supervisor', email: 'nominated-supervisor@example.test', relationship: 'Former supervisor' }
  assert.equal((await nominate(first)).status, 400, 'record consent before nominating')
  assert.equal((await nominate({ ...first, consent: 'yes' }, other)).status, 404)
  assert.equal((await nominate({ ...first, consent: 'yes' }, '')).status, 401)
  assert.equal((await nominate({ ...first, consent: 'yes' })).status, 303)
  assert.equal((await nominate({ ...first, email: first.email.toUpperCase(), consent: 'yes' })).status, 409)
  assert.equal((await nominate({ name: 'Nominated Colleague', email: 'nominated-colleague@example.test', relationship: 'Former colleague', consent: 'yes' })).status, 303)
  const view = (await state(recruiter)).references
  const nominations = view.requests.find(r => r.application === application)
  assert.deepEqual(nominations.referees.map(r => r.name), [first.name, 'Nominated Colleague'])
  const [supervisor, colleague] = nominations.referees
  await cmd('reference-link', { application, referee: supervisor.id }, ivy, 403)
  const issue = (referee, days) => cmd('reference-link', { application, referee: referee.id, days }, recruiter)
  const original = await issue(supervisor, 7), active = await issue(supervisor, 7), expiring = await issue(colleague, 1)
  assert.equal((await send(original.path)).status, 404, 'replacing a link revokes it')
  assert.ok(!(await send('/api/lodge/state', undefined, recruiter)).text.includes(active.path), 'the shareable link is absent from workspace reads')
  assert.ok(!(await send(account, undefined, candidate)).text.includes(active.path), 'the shareable link is absent from the candidate account')
  const newQuestion = 'Describe their work on a safety incident'
  await cmd('reference-questionnaire', { application, version: 1, questions: [newQuestion], roles: ['owner', 'manager', 'interviewer'] }, recruiter)
  const firstPage = await send(active.path)
  assert.equal(firstPage.status, 200)
  assert.equal(firstPage.headers.get('cache-control'), 'no-store')
  assert.equal(firstPage.headers.get('referrer-policy'), 'strict-origin')
  assert.match(firstPage.text, /Questionnaire version 1/)
  assert.ok(firstPage.text.includes(questions[0]) && !firstPage.text.includes(newQuestion))
  assert.ok(firstPage.text.includes(first.name) && !firstPage.text.includes(colleague.name))
  const answerFields = [...firstPage.text.matchAll(/<textarea name="([^"]+)"/g)].map(match => match[1])
  assert.equal(answerFields.length, 2)
  const answer = 'Led the kickoff and identified a delivery risk'
  const answers = { [answerFields[0]]: answer, [answerFields[1]]: 'Planning and incident response' }
  assert.equal((await send(active.path, form(answers))).status, 400)
  const submission = () => form({ ...answers, consent: 'yes' })
  assert.equal((await send(active.path, submission(), '', { origin: 'https://foreign.example.test' })).status, 403)
  const simultaneous = await Promise.all([send(active.path, submission()), send(active.path, submission())])
  assert.deepEqual(simultaneous.map(r => r.status).sort(), [200, 409])
  assert.match(simultaneous.find(r => r.status === 200).text, /Reference received/)
  assert.equal((await send(active.path, submission())).status, 409)
  await cmd('reference-link', { application, referee: supervisor.id }, recruiter, 409)
  await h.setTime(expiring.expiresAt)
  assert.equal((await send(expiring.path)).status, 410)
  assert.equal((await send(expiring.path, submission())).status, 410)

  const exportPath = '/api/lodge/download/references/' + application
  const authorized = await send(exportPath, undefined, recruiter)
  assert.equal(authorized.status, 200)
  const { records } = authorized.value
  assert.equal(records.length, 1)
  assert.equal(records[0].versions.length, 1)
  const response = records[0].versions[0]
  assert.deepEqual(response.referee, first)
  assert.deepEqual([response.method, response.questionnaireVersion, response.answers[0].answer], ['online-submission', 1, answer])
  assert.equal(response.consentConfirmedAt, response.at)
  assert.equal((await state(recruiter)).references.records.find(r => r.id === supervisor.id).versions[0].answers[0].answer, answer)
  for (const who of [ivy, ian]) {
    assert.equal((await send(exportPath, undefined, who)).status, 404)
    assert.ok(!(await send('/api/lodge/state', undefined, who)).text.includes(answer))
  }
  assert.ok(!(await send(account, undefined, candidate)).text.includes(answer))
  const candidateExport = '/api/lodge/download/candidate/' + before.candidate
  assert.ok((await send(candidateExport, undefined, owner)).text.includes(answer))
  await cmd('reference-questionnaire', { application, version: 2, questions, roles: ['owner'] }, recruiter)
  assert.equal((await send(exportPath, undefined, recruiter)).status, 404, 'removing the reader role immediately hides responses')
  assert.ok(!(await send('/api/lodge/state', undefined, recruiter)).text.includes(answer))
  const after = (await state()).applications.find(a => a.id === application)
  assert.deepEqual([after.status, after.stage, after.history], [before.status, before.stage, before.history])

  const replacement = await issue(colleague, 7)
  await cmd('move', { application, to: 'withdrawn', closeReason: 'other-offer', reason: 'Candidate withdrew' }, recruiter)
  assert.equal((await send(replacement.path, submission())).status, 410, 'a closed application no longer accepts references')
  await h.setTime(new Date(Date.parse(expiring.expiresAt) + 60_000).toISOString())
  await cmd('reopen', { application, to: stage, reason: 'Candidate returned' }, recruiter)
  assert.equal((await send(replacement.path)).status, 410, 'reopening never reactivates an old link')
  assert.equal((await state(recruiter)).references.requests.find(r => r.application === application).referees.find(r => r.id === colleague.id).needsNewLink, true)
  const reissued = await issue(colleague, 7)
  assert.equal((await send(reissued.path)).status, 200)
  await cmd('move', { application, to: 'withdrawn', closeReason: 'other-offer', reason: 'Candidate withdrew again' }, recruiter)
  const erased = await send('/api/lodge/delete-candidate', { candidate: before.candidate, confirm: name, reason: 'Applicant asked' }, owner)
  assert.equal(erased.status, 200)
  assert.deepEqual([erased.value.counts['reference-request'], erased.value.counts['reference-record']], [1, 1])
  assert.equal((await send(reissued.path)).status, 404)
}
