import assert from 'node:assert/strict'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { businessHarness } from './harness.mjs'
import { enterpriseJob } from './enterprise-flow.mjs'
import { integrationsPath } from './integration-api-flow.mjs'
import { folderEntries, zip } from './zip.mjs'

export async function checkStageWebhooks(t) {
  const endpoint = 'https://receiver.example.com/stage-changes'
  const received = [], downstream = new Set(), receiverErrors = []
  let secret, h
  const server = createServer(async (request, response) => {
    try {
      request.setEncoding('utf8')
      let body = ''
      for await (const chunk of request) body += chunk
      const event = JSON.parse(body), timestamp = request.headers['x-lodge-timestamp']
      const signature = request.headers['x-lodge-signature'] ?? ''
      const expected = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex')
      const verified = /^sha256=[a-f0-9]{64}$/.test(signature) && timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
      const persisted = await h.db.prepare("SELECT value FROM l_records WHERE kind='stage-event' AND id=?").bind(event.id).first()
      received.push({ body, event, verified, timestamp, eventId: request.headers['x-lodge-event-id'], committedTo: persisted && JSON.parse(persisted.value).to })
      if (verified) downstream.add(event.id)
      if (verified && received.length === 1) response.writeHead(307, { location: 'https://receiver.example.com/redirected' }).end()
      else response.writeHead(verified ? 204 : 401).end()
    } catch (error) { receiverErrors.push(error.name); response.writeHead(500).end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const localReceiver = 'http://127.0.0.1:' + server.address().port + '/stage-changes'
  h = await businessHarness({ bindings: { INSTALLATION_KEY: randomBytes(32).toString('hex') }, outboundService: async request => {
    // Only the network edge is redirected. The HTTP receiver sees the exact signed request.
    assert.equal(request.url, endpoint)
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.has('cookie'), false)
    assert.equal(request.headers.has('authorization'), false)
    const headers = Object.fromEntries(['content-type', 'x-lodge-event-id', 'x-lodge-timestamp', 'x-lodge-signature']
      .map(name => [name, request.headers.get(name)]))
    return fetch(localReceiver, { method: request.method, headers, body: await request.text(), redirect: 'manual' })
  } })
  t.after(() => h.close())

  const adminEmail = 'webhook-admin@example.test'
  const admin = await h.member(adminEmail, ['admin'])
  const manager = await h.member('webhook-manager@example.test', ['manager'])
  const agent = await h.member('webhook-agent@example.test', [], 'Webhook agent', { agent: true, actsFor: adminEmail })
  const job = await enterpriseJob(h, 'Subscribed job')
  const secondJob = await enterpriseJob(h, 'Second subscribed job')
  const otherJob = await enterpriseJob(h, 'Unsubscribed job')
  const privateJob = await enterpriseJob(h, 'Confidential job')
  await h.command('vacancy-privacy', { id: privateJob.id, confidential: true, namedPeople: [], publicTitle: 'Confidential position' })
  const create = { name: 'Stage receiver', endpoint, jobs: [job.id, secondJob.id], approved: true }
  const path = integrationsPath + '/webhooks'
  for (const [cookie, status] of [['', 401], [manager, 403], [agent, 403]]) {
    assert.equal((await h.send(path, create, cookie)).status, status)
  }
  assert.equal((await h.send(path, create, admin, { origin: 'https://other.example.com' })).status, 403)
  for (const input of [{ approved: false }, { jobs: [] }, { endpoint: 'https://127.0.0.1/stages' }, { endpoint: 'http://receiver.example.com/insecure' }, { endpoint: 'https://user@receiver.example.com/stages' }]) {
    assert.equal((await h.send(path, { ...create, ...input }, admin)).status, 400)
  }
  assert.equal((await h.send(path, { ...create, jobs: [privateJob.id] }, admin)).status, 403)

  const issued = await h.send(path, create, admin)
  assert.equal(issued.status, 201)
  secret = issued.value.secret
  assert.ok(/^[a-f0-9]{64}$/.test(secret))
  assert.equal(issued.headers.get('cache-control'), 'no-store')
  assert.deepEqual(issued.value.webhook.jobs, [job.id, secondJob.id])
  const sub = issued.value.webhook.id
  const get = async (cookie = admin) => {
    const response = await h.send(integrationsPath, undefined, cookie)
    assert.equal(response.status, 200)
    assert.ok(!response.text.includes(secret), 'management never reads back the signing secret')
    return response.value.webhooks.find(webhook => webhook.id === sub)
  }
  const add = (vacancy, suffix) => h.command('candidate', { name: 'Webhook candidate ' + suffix,
    email: 'webhook-' + suffix + '@example.test', source: 'Direct', consentBasis: 'application', vacancy: vacancy.id })
  const candidate = await add(job, 'selected'), second = await add(secondJob, 'second'), outside = await add(otherJob, 'outside')
  const move = (person, to, status = 200) => h.command('move', { application: person.application.id, to, reason: 'Private hiring rationale' }, h.owner, status)
  assert.equal(received.length, 0, 'intake does not send stage-change webhooks')
  await move(outside, otherJob.stages[1].id)
  await move(candidate, 'unknown-stage', 400)
  await move(candidate, candidate.application.stage, 409)
  assert.equal(received.length, 0, 'unsubscribed jobs and refused moves do not send')
  assert.deepEqual((await get()).deliveries, [])
  const archive = { filename: 'workable-export.zip', base64: zip(await folderEntries('fixtures/workable-full-export')).toString('base64') }
  const plan = await h.send('/api/lodge/import/preview', archive, h.owner)
  assert.equal(plan.status, 200)
  assert.equal((await h.send('/api/lodge/import/commit', { ...archive, fingerprint: plan.value.plan.fingerprint }, h.owner)).status, 200)
  const imported = (await h.state()).vacancies.find(vacancy => vacancy.imported && vacancy.title === 'Site supervisor')
  const cutover = { importedJob: imported.id, target: job.id, stages: {
    Applied: job.stages.find(stage => stage.name === 'Applied').id,
    Interview: job.stages.find(stage => stage.name === 'Interview').id,
  }, approval: 'fresh', contactBasis: 'none' }
  const preview = await h.command('cutover-preview', cutover)
  const activated = await h.command('cutover', { ...cutover, fingerprint: preview.fingerprint })
  assert.ok(activated.moved.length)
  assert.equal(received.length, 0, 'import and cutover record history without sending')
  assert.deepEqual((await get()).deliveries, [])

  await move(candidate, job.stages[1].id)
  assert.equal(received.length, 1, JSON.stringify({ receiverErrors, deliveries: (await get()).deliveries.map(delivery => delivery.attempts) }))
  const first = received[0]
  assert.equal(first.verified, true)
  assert.match(first.timestamp, /^\d+$/)
  assert.equal(first.eventId, first.event.id)
  assert.equal(first.committedTo, job.stages[1].id, 'the receiver observes a committed stage history record')
  assert.deepEqual(first.event, { id: first.event.id, type: 'application.stage_changed', version: 1, occurredAt: new Date(first.event.occurredAt).toISOString(),
    application: candidate.application.id, job: job.id, from: candidate.application.stage, to: job.stages[1].id })
  const failed = (await get()).deliveries[0]
  assert.equal(failed.event, first.event.id)
  assert.deepEqual(failed.attempts.map(a => [a.status, a.httpStatus]), [['failed', 307]], 'Lodge does not follow a receiver redirect')
  const replay = path + '/' + sub + '/events/' + first.event.id + '/replay'
  assert.equal((await h.send(replay, {}, h.owner)).status, 404, 'another admin cannot assume endpoint approval')

  // Live access changes are rechecked both for history and for future stage changes.
  await h.command('candidate-privacy', { id: candidate.candidate.id, private: true, namedPeople: [] })
  assert.deepEqual((await get()).deliveries, [])
  assert.equal((await h.send(replay, {}, admin)).status, 404)
  await move(candidate, job.stages[2].id)
  assert.equal(received.length, 1)
  await h.command('candidate-privacy', { id: candidate.candidate.id, private: false, namedPeople: [] })

  const secondSignIn = await h.signIn(adminEmail)
  const retried = await h.send(replay, {}, secondSignIn)
  assert.equal(retried.status, 202)
  assert.equal(retried.value.eventId, first.event.id)
  assert.equal(received.length, 2)
  assert.equal(received[1].verified, true)
  assert.equal(received[1].body, first.body)
  assert.equal(received[1].eventId, first.event.id)
  assert.equal(downstream.size, 1, 'a receiver can deduplicate retries by stable event ID')
  const replayed = (await get()).deliveries[0]
  assert.deepEqual(replayed.attempts.map(a => [a.status, a.httpStatus]), [['failed', 307], ['accepted', 204]])
  assert.equal(replayed.attempts[1].id, retried.value.attemptId)
  assert.notEqual(replayed.attempts[0].id, replayed.attempts[1].id)

  const secondMove = { application: second.application.id, to: secondJob.stages[1].id, reason: 'Stage decision' }
  const race = await Promise.all([1, 2].map(() => h.send('/api/lodge/command/move', secondMove, h.owner)))
  assert.deepEqual(race.map(result => result.status).sort(), [200, 409])
  assert.equal(received.length, 3)
  assert.equal(received[2].event.job, secondJob.id)
  assert.equal((await h.send('/auth/signout', {}, admin)).status, 204)
  assert.equal((await get(secondSignIn)).active, false)
  assert.equal((await h.send(replay, {}, secondSignIn)).status, 409, 'a new sign-in does not revive the original approval')
  assert.deepEqual((await get(secondSignIn)).deliveries.find(item => item.event === first.event.id).attempts, replayed.attempts)
  await move(second, secondJob.stages[2].id)
  assert.equal(received.length, 3)
  const stopped = (await get(secondSignIn)).deliveries.find(item => item.status === 'withheld')
  assert.equal(stopped.application, second.application.id)
  assert.equal((await h.send(path + '/' + sub + '/revoke', {}, secondSignIn)).status, 200)
  assert.equal((await h.send(replay, {}, secondSignIn)).status, 409)

  await h.command('move', { application: candidate.application.id, to: 'withdrawn', closeReason: 'other-offer', reason: 'Candidate withdrew' })
  const erased = await h.send('/api/lodge/delete-candidate', { candidate: candidate.candidate.id, confirm: candidate.candidate.name, reason: 'Candidate request' }, h.owner)
  assert.equal(erased.status, 200)
  const history = await get(secondSignIn)
  assert.ok(history.revokedAt)
  assert.deepEqual(history.deliveries.map(item => item.application), [second.application.id, second.application.id])
}
