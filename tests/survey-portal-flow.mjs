import assert from 'node:assert/strict'
import { careersJob } from './careers-driver.mjs'
import { businessHarness } from './harness.mjs'

const form = fields => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

export async function checkSurveyPortal(t) {
  const h = await businessHarness({ clock: '2030-05-01T12:00:00.000Z' })
  t.after(() => h.close())
  const { command, send, owner, state } = h
  const job = await careersJob(command, 'Portal survey crew')
  const trigger = job.stages.at(-1).id
  const configure = (event, title) => command('survey-configure', {
    vacancy: job.id, trigger: event, title, questions: ['How clear was the process?'],
    language: 'en', subject: 'Experience survey', invitation: 'Share voluntary feedback.', enabled: true,
  })
  const stage = await configure(trigger, 'Interview experience')
  await configure('withdrawn', 'Withdrawal experience')
  const report = async (survey, cookie = owner) => {
    const result = await send('/api/lodge/reports/surveys', undefined, cookie)
    assert.equal(result.status, 200)
    return result.value.surveys.find(row => row.id === survey.id)
  }
  const outbox = async () => (await h.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence DESC').all()).results
  const lastMail = async email => (await outbox()).map(row => JSON.parse(row.message)).find(message => message.to.includes(email))
  const applicants = []
  for (let i = 0; i < 7; i++) {
    const name = 'Survey candidate ' + i, email = `portal-survey-${i}@example.test`
    const receipt = await send('/jobs/' + job.slug, form({ name, email, noticeVersion: '1', consent: 'yes' }))
    assert.equal(receipt.status, 200, receipt.text)
    const code = receipt.text.match(/LDG-[A-F0-9]{8}/)[0]
    const { receipts, applications } = await state()
    const app = applications.find(row => row.id === receipts.find(row => row.id === code).application)
    assert.equal((await send('/auth/invite', { email, displayName: name, role: 'member', returnTo: '/candidate' }, owner)).status, 202)
    const link = (await lastMail(email)).text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]
    const session = await send('/auth/confirm', { token: new URL(link).searchParams.get('token') })
    assert.equal(session.status, 303)
    const account = '/candidate/receipts/' + code + '/account'
    applicants.push({ email, app, account, path: account + '/survey', cookie: session.cookie })
  }
  const [anonymous, identified, , , emailed, optedOut, refused] = applicants
  const get = (person, path = person.path) => send(path, undefined, person.cookie)
  const post = (person, fields, path = person.path) => send(path, form(fields), person.cookie)
  const questionnaire = page => {
    assert.equal(page.status, 200, page.text)
    return page.text.match(/name="questionnaire" value="([^"]+)"/)[1]
  }
  assert.doesNotMatch((await get(anonymous, anonymous.account)).text, /Candidate experience survey/)
  assert.equal((await get(anonymous)).status, 404, 'before the configured stage')

  for (const { app } of applicants) await command('move', { application: app.id, to: trigger, reason: 'Interview completed' })
  assert.equal((await send(anonymous.path)).status, 401)
  assert.equal((await get(identified, anonymous.path)).status, 404)
  assert.equal((await post(identified, { action: 'opt-in' }, anonymous.path)).status, 404)
  assert.equal((await send(anonymous.path, form({ action: 'opt-in' }), anonymous.cookie, { origin: 'https://foreign.example.test' })).status, 403)
  assert.ok((await get(anonymous, anonymous.account)).text.includes(anonymous.path))
  assert.equal((await report(stage)).invitations, 0, 'account reads do not opt the candidate in')

  await command('survey-consent', { application: emailed.app.id, basis: 'Candidate opted in by phone', enabled: true })
  assert.equal((await send('/surveys/send', form({ application: emailed.app.id, survey: stage.id, confirm: 'yes' }), owner)).status, 200)
  const emailLink = new URL((await lastMail(emailed.email)).text.match(/http:\/\/\S+\/surveys\/respond\/\S+/)[0]).pathname
  const mailCount = (await outbox()).length
  const candidateRecords = async () => {
    const { applications, candidates } = await state()
    return [applications.find(row => row.id === anonymous.app.id), candidates.find(row => row.id === anonymous.app.candidate)]
  }
  const originalRecords = await candidateRecords()

  const answer = (key, mode = 'anonymous', score = '3') => ({
    action: 'share', questionnaire: key, consent: 'yes', mode, identify: mode === 'identified' ? 'yes' : '', 'score-0': score,
  })
  for (const [i, person] of applicants.slice(0, 6).entries()) {
    const page = await get(person)
    const key = questionnaire(page)
    if (person !== emailed) {
      assert.match(page.text, /Opt in to this survey/)
      assert.doesNotMatch(page.text, /How clear was the process/)
      assert.equal((await post(person, answer(key))).status, 409, 'a direct answer cannot skip opt-in')
      assert.equal((await post(person, { action: 'opt-in', questionnaire: key })).status, 303)
    }
    assert.match((await get(person)).text, /How clear was the process[\s\S]*Anonymous/)
    if (person === optedOut) {
      assert.equal((await post(person, { preference: 'none' }, person.account + '/preferences')).status, 303)
      assert.equal((await post(person, answer(key))).status, 404, 'contact opt-out cancels an open survey')
      assert.doesNotMatch((await get(person, person.account)).text, /Candidate experience survey/)
      continue
    }
    const fields = answer(key, i === 0 ? 'anonymous' : 'identified', i === 0 ? '5' : '3')
    assert.equal((await post(person, { ...fields, consent: '' })).status, 400)
    if (i === 1) assert.equal((await post(person, { ...fields, identify: '' })).status, 400)
    const results = await Promise.all([post(person, fields), post(person, fields)])
    assert.deepEqual(results.map(result => result.status).sort(), [303, 409])
    assert.match((await get(person)).text, /Your experience was recorded/)
    assert.doesNotMatch((await get(person, person.account)).text, /Candidate experience survey/)
    const summary = await report(stage)
    assert.equal(summary.responses, i + 1)
    assert.equal(summary.suppressed, i < 4)
    assert.deepEqual(summary.averages, i < 4 ? null : [3.4])
  }
  assert.equal((await send(emailLink)).status, 404, 'the portal and emailed link share a single response')
  await command('survey-consent', { application: refused.app.id, basis: 'Candidate declined by phone', enabled: false })
  assert.equal((await get(refused)).status, 404, 'a recorded external refusal also blocks portal surveys')
  assert.doesNotMatch((await get(refused, refused.account)).text, /Candidate experience survey/)
  const results = await report(stage)
  assert.deepEqual([results.invitations, results.emailHandoffs, results.portalOptIns, results.responses, results.responseRate], [6, 1, 5, 5, 5 / 6])
  assert.deepEqual(results.identified.map(row => row.application).sort(), applicants.slice(1, 5).map(x => x.app.id).sort())
  assert.match((await send('/surveys/settings', undefined, owner)).text, /Responses 5 · Email handoffs 1 · Portal opt-ins 5/)
  const exported = await send('/api/lodge/download/candidate/' + anonymous.app.candidate, undefined, owner)
  assert.equal(exported.status, 200)
  assert.deepEqual(exported.value.surveyResponses, [])
  assert.deepEqual(await candidateRecords(), originalRecords, 'feedback leaves candidate and application records unchanged')

  assert.equal((await post(anonymous, { confirm: 'yes' }, anonymous.account + '/withdraw')).status, 303)
  assert.match((await get(anonymous, anonymous.account)).text, /Withdrawal experience/)
  const outdated = questionnaire(await get(anonymous))
  const closure = await configure('withdrawn', 'Updated withdrawal experience')
  assert.equal((await post(anonymous, { action: 'opt-in', questionnaire: outdated })).status, 409, 're-review invalidates the old form')
  const key = questionnaire(await get(anonymous))
  assert.equal((await post(anonymous, { action: 'opt-in', questionnaire: key })).status, 303)
  assert.equal((await outbox()).length, mailCount, 'portal participation sends no mail')

  await h.setTime('2030-05-30T23:59:59.999Z')
  anonymous.cookie = await h.signIn(anonymous.email)
  const currentOwner = await h.signIn('owner@example.test')
  const signedInMailCount = (await outbox()).length
  assert.equal((await post(anonymous, answer(key))).status, 303)
  assert.equal((await report(closure, currentOwner)).responses, 1, 'the last eligible answer still counts')
  assert.equal((await outbox()).length, signedInMailCount, 'portal submission sends no mail')

  await h.setTime('2030-05-31T00:00:00.000Z')
  assert.equal((await get(anonymous)).status, 404, 'the closure window expires with the aggregate bucket')
  assert.equal((await report(stage, currentOwner)).responses, 0)
  assert.equal((await report(closure, currentOwner)).responses, 0)
}
