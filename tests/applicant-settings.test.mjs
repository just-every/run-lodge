import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { BUSINESS } from './harness.mjs'
import { hiringScenario } from './hiring-fixture.mjs'

test('Candidate intake and the California notice require a saved retention period', async t => {
  const { h, cmd, openJob } = await hiringScenario(t)
  const job = await openJob('Welder')
  const resume = { name: 'sample.txt', mediaType: 'text/plain', base64: Buffer.from('Sample resume').toString('base64') }
  const person = { name: 'Sample Person', source: 'Manual', consentBasis: 'manual' }
  const submission = { ...person, vacancy: job.id, email: 'sample@example.test', resume, confirmed: true, consentNote: 'Agreed to share' }
  const intake = await cmd('resume-upload', { file: resume })
  const review = await cmd('resume-preview', { id: intake.id, ...person })
  const referral = await cmd('referral-submit', submission)
  const agency = await cmd('agency', { name: 'Example Agency', email: 'agency@example.test' })
  await cmd('agency-job', { agency: agency.id, vacancy: job.id })
  assert.equal((await h.send('/api/lodge/invite', { email: agency.email }, h.owner)).status, 200)
  const agencyCookie = await h.signIn(agency.email)
  const pending = await cmd('agency-submit', submission, agencyCookie)
  // An upgraded installation can already have published jobs and reviewed intake.
  await h.db.prepare("UPDATE l_records SET value=json_remove(value,'$.retentionDays'), revision=? WHERE kind='business' AND id='main'").bind(crypto.randomUUID()).run()
  const expected = /applicant data retention period under People → Business/
  for (const [op, body, who] of [
    ['candidate', person], ['candidate', { ...person, retainUntil: '2099-01-01' }],
    ['resume-commit', { id: intake.id, token: review.token, confirmed: true }],
    ['referral-submit', submission], ['referral-review', { id: referral.id, outcome: 'accepted', reason: 'Reviewed' }],
    ['agency-submit', submission, agencyCookie], ['agency-review', { id: pending.id, outcome: 'Accepted-credited', reason: 'Reviewed' }],
    ['cpra-notice', { confirmStatement: true }],
  ]) assert.match((await cmd(op, body, who, 409)).error, expected, op)
  for (const [path, body] of [['/api/lodge/import/preview', {}], ['/api/lodge/import/commit', {}], ['/api/lodge/cpra-notice', undefined]]) {
    const result = await h.send(path, body, h.owner)
    assert.equal(result.status, 409)
    assert.match(result.value.error, expected)
  }
  const state = await h.state()
  assert.equal(state.candidates.length, 0)
  assert.equal(state.cpraNotice, null)
  assert.match(state.cpraBlocked, expected)
  await cmd('business', { ...BUSINESS, retentionDays: 75 })
  assert.match((await h.send('/api/lodge/cpra-notice', undefined, h.owner)).value.categories[0].retention, /75 days/)
})

test('Placeholder notice and contact each block publishing, staff capture and QR registration', async t => {
  const { h, cmd } = await hiringScenario(t)
  const manifest = JSON.parse(await readFile('rer-setup.json', 'utf8'))
  const event = await cmd('event', { name: 'Career fair', kind: 'meetup', location: 'Denver', date: '2026-12-01' })
  const job = await cmd('vacancy', { title: 'Welder', location: 'Denver' })
  for (const [field, variable, label] of [
    ['privacyNotice', 'APPLICANT_PRIVACY_NOTICE', 'applicant privacy notice'],
    ['accommodationContact', 'ACCOMMODATION_CONTACT', 'accommodation contact'],
  ]) {
    await cmd('business', { ...BUSINESS, [field]: manifest.fields.find(f => f.name === variable).localDefault })
    const expected = new RegExp('People → Business.*: ' + label + '\\.')
    assert.match((await cmd('publish', { id: job.id }, h.owner, 409)).error, expected)
    assert.match((await cmd('event-capture', { event: event.id, captureId: 'capture-at-fair' }, h.owner, 409)).error, expected)
    assert.deepEqual((await h.state()).events[0].missingSettings, [label])
    for (const body of [undefined, new FormData()]) {
      const response = await h.send('/events/' + event.token, body)
      assert.equal(response.status, 409)
      assert.match(response.text, expected)
    }
  }
  assert.equal((await h.state()).candidates.length, 0)
})
