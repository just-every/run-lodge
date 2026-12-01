import assert from 'node:assert/strict'
import { applicationEmailFixture } from './application-email-flow.mjs'

export async function checkMonthlyReports(t) {
  const h = await applicationEmailFixture({
    clock: '2026-11-01T03:59:59.999Z', activate: false,
    bindings: { MAIL_PROVIDER: 'development', MAIL_API_KEY: '' },
  })
  t.after(() => h.close())
  const api = '/api/lodge/reports/monthly', inbox = '/api/lodge/reports/inbox'
  const manager = 'monthly-manager@example.test', revoked = 'monthly-revoked@example.test'
  await h.member(manager, ['manager'])
  await h.member(revoked, ['manager'])
  const admin = await h.member('monthly-admin@example.test', ['admin'], 'Recruiting admin', { seePrivate: true })
  await h.command('hiring-team', { id: h.job.id, recruiters: [manager, revoked], coordinators: [], hiringManagers: ['owner@example.test'] })
  const read = async (path, cookie) => {
    const r = await h.send(path, undefined, cookie)
    assert.equal(r.status, 200, r.text)
    return r.value
  }
  const spec = { jobs: [h.job.id], recipients: [manager, 'owner@example.test', revoked], firstDate: '2026-12-01', clock: '00:00' }
  const setup = await read('/reports/monthly', admin)
  assert.match(setup, /action="\/reports\/monthly\/preview"/)
  assert.equal((await h.send(inbox)).status, 401)
  assert.equal((await h.send(api + '/preview', spec, await h.signIn(manager))).status, 403)
  assert.equal((await h.send(api + '/preview', { ...spec, firstDate: '2026-12-02' }, admin)).status, 400)
  const draft = await h.send(api + '/preview', spec, admin)
  assert.equal(draft.status, 200, draft.text)
  assert.equal(draft.value.preview.dueAt, '2026-12-01T05:00:00.000Z')
  assert.deepEqual(draft.value.samples[0].report.period, { from: '2026-11-01', to: '2026-11-30' })
  const leap = await h.send(api + '/preview', { ...spec, firstDate: '2028-03-01' }, admin)
  assert.deepEqual(leap.value.samples[0].report.period, { from: '2028-02-01', to: '2028-02-29' })

  const form = new FormData()
  for (const [key, value] of Object.entries({ jobs: h.job.id, recipientText: spec.recipients.join(', '), firstMonth: '2026-12', clock: '00:00' })) form.set(key, value)
  const previewPage = await h.send('/reports/monthly/preview', form, admin)
  assert.equal(previewPage.status, 200)
  assert.match(previewPage.text, /Review monthly report/)
  const confirm = new FormData()
  for (const input of previewPage.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) confirm.append(input[1], input[2])
  confirm.set('reviewed', 'yes'); confirm.set('enabled', 'yes')
  const installed = await h.send('/reports/monthly', confirm, admin)
  assert.equal(installed.status, 303)
  assert.equal(installed.headers.get('location'), '/reports/monthly')
  const approval = { ...spec, reviewKey: draft.value.reviewKey, enabled: true, reviewed: true }
  assert.equal((await h.send(api, { ...approval, recipients: [manager] }, admin)).status, 409)
  const enabled = await h.send(api, approval, admin)
  assert.equal(enabled.status, 201, enabled.text)
  const id = enabled.value.schedule.id
  assert.equal((await h.send(api + '/' + id + '/cancel', {}, admin)).status, 200)
  assert.equal((await h.send(api, approval, admin)).status, 409, 'a confirmation from before cancellation is stale')
  const fresh = await h.send(api + '/preview', spec, admin)
  assert.equal(fresh.status, 200)
  const resumed = { ...approval, reviewKey: fresh.value.reviewKey }
  for (let submission = 0; submission < 2; submission++) {
    const result = await h.send(api, resumed, admin)
    assert.equal(result.status, 201)
    assert.equal(result.value.schedule.id, id)
    assert.equal(result.value.schedule.enabled, true, 'a fresh review of the same configuration re-enables it')
  }
  assert.equal((await read(api, admin)).schedules.length, 1)

  const add = async (name, owner) => (await h.command('candidate', { name, email: name + '@example.test', source: 'Referral', consentBasis: 'application', vacancy: h.job.id }, owner)).application
  await add('before-november', h.owner)
  await h.setTime('2026-11-01T04:00:00.000Z')
  const included = await add('start-of-november', h.owner)
  const privatePerson = await h.command('candidate', { name: 'Private applicant', email: 'private.monthly@example.test', source: 'Referral', consentBasis: 'application', vacancy: h.job.id })
  await h.command('candidate-privacy', { id: privatePerson.candidate.id, private: true })
  await h.command('move', { application: included.id, to: h.job.stages[1].id, reason: 'Reviewed' })
  await h.setTime('2026-12-01T04:59:59.999Z')
  let owner = await h.signIn('owner@example.test'), managerCookie = await h.signIn(manager)
  await add('end-of-november', owner)
  await h.command('member', { email: revoked, name: 'Previous recipient', roles: ['manager'], active: false }, owner)
  const tick = at => h.mf.getWorker().then(w => w.scheduled({ scheduledTime: Date.parse(at), cron: '0 * * * *' }))
  const mailCount = (await h.mails()).length
  await tick('2026-12-01T04:59:59.999Z')
  assert.deepEqual((await read(inbox, managerCookie)).reports, [])
  await h.setTime('2026-12-01T05:00:00.000Z')
  await add('start-of-december', owner)
  await h.command('move', { application: included.id, to: h.job.stages[2].id, reason: 'December review' }, owner)
  await Promise.all([tick('2026-12-01T05:00:00Z'), tick('2026-12-01T05:00:00Z')])
  const atCutoff = (await read(inbox, managerCookie)).reports
  assert.equal(atCutoff.length, 1)
  await h.restart()
  await h.setTime('2026-12-02T15:00:00Z')
  await tick('2026-12-02T15:00:00Z')
  assert.equal((await h.mails()).length, mailCount, 'publishing and replay generate no mail')
  assert.equal(h.edge.checks, 0, 'no outbound sender checks')
  owner = await h.signIn('owner@example.test'); managerCookie = await h.signIn(manager)
  const entries = (await read(inbox, managerCookie)).reports, owners = (await read(inbox, owner)).reports
  assert.deepEqual(entries, atCutoff, 'replay preserves the original inbox entry'); assert.equal(owners.length, 1); assert.notEqual(entries[0].id, owners[0].id)
  const path = '/reports/inbox/' + entries[0].id
  assert.ok((await read('/reports/inbox', managerCookie)).includes('href="' + path + '"'))
  const privatePage = await read(path, managerCookie)
  assert.match(privatePage, /Source conversion/); assert.match(privatePage, /Recruiting funnel/)
  const report = await read(path + '?download=1', managerCookie)
  assert.equal((await read(inbox + '/' + owners[0].id, owner)).source.total.denominator, 3)
  assert.ok(!JSON.stringify(report).includes(privatePerson.candidate.id))
  assert.deepEqual([report.start, report.endExclusive, report.zone], ['2026-11-01T04:00:00.000Z', '2026-12-01T05:00:00.000Z', 'America/New_York'])
  assert.deepEqual([report.source.total.numerator, report.source.total.denominator], [1, 2])
  assert.deepEqual(report.funnel.jobs[0].stages.slice(0, 3).map(s => s.numerator), [2, 1, 0])
  const outcome = (await read(api, await h.signIn('monthly-admin@example.test'))).schedules[0]
  assert.equal(outcome.nextDate, '2027-01-01')
  assert.deepEqual(outcome.attempts.map(a => [a.recipient, a.status]).sort(), [[manager, 'available'], [revoked, 'withheld'], ['owner@example.test', 'available']].sort())
  assert.equal((await h.send(path, undefined, owner)).status, 404)
  await h.command('hiring-team', { id: h.job.id, recruiters: [], coordinators: [], hiringManagers: ['owner@example.test'] }, owner)
  assert.deepEqual((await read(inbox, managerCookie)).reports, [])
  for (const link of [path, path + '?download=1']) assert.equal((await h.send(link, undefined, managerCookie)).status, 403)
  await h.setTime('2027-01-02T15:00:00Z')
  await tick('2027-01-02T15:00:00Z')
  const january = (await read(inbox, await h.signIn('owner@example.test'))).reports
  assert.deepEqual(january.map(r => r.period), [{ from: '2026-12-01', to: '2026-12-31' }, { from: '2026-11-01', to: '2026-11-30' }])
}
