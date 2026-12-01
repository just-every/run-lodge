import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { bookingFixture, candidateForm, latestMail } from './candidate-driver.mjs'
import { accessToken, autonomousPolicy, seconds, signJws } from '../src/modules/agent-door/conformance/crypto.mjs'
import { createProtocol, errorCode } from '../src/modules/agent-door/conformance/protocol.mjs'

export async function checkInterviewEvents() {
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { privateKey, kid: randomUUID(), issuer: 'https://lodge-interview-fixture.invalid', installationId: randomUUID() }
  const keys = { [signer.kid]: await webcrypto.subtle.exportKey('jwk', publicKey) }
  const { h, alice, bob, cookie, slots, interview, path, otherInterview } = await bookingFixture({ bindings: {
    RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  } })
  try {
    const { email, name } = (await h.state()).actor
    const business = 'interview-fixture', sub = 'fixture-owner', iat = seconds()
    const reviewer = { id: 'fixture-reviewer', email: 'interview-reviewer@example.test', name: 'Interview reviewer', role: 'member', invite: 1 }
    const settings = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', {
      v: 1, iss: signer.issuer, aud: h.origin, sub: signer.installationId, business, email, owner_id: sub,
      jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: [reviewer],
    })
    assert.equal((await h.send('/api/rer/business-settings', { settings })).status, 200)
    const agentId = randomUUID(), agentEmail = 'interview-agent@example.test'
    const member = { email: agentEmail, name: 'Interview agent', agent: true, actsFor: email, businessAgentId: agentId }
    await h.member(agentEmail, [], member.name, member)
    const surface = JSON.parse(await readFile('agent-surface.json', 'utf8'))
    const c = createProtocol({
      fetch: (url, init) => h.mf.dispatchFetch(url, init), origin: h.origin, surface, signer,
      person: { email, sub, cookie: h.owner }, business, consent: randomUUID(), agentId, seq: 0, revision: 0, points: [],
    })
    const invitation = await latestMail(h, reviewer.email)
    const confirm = new URL(invitation.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0])
    const signedIn = await h.send('/auth/confirm', { token: confirm.searchParams.get('token') })
    assert.equal(signedIn.status, 303)
    const reviewerAgent = randomUUID()
    await h.command('member', { email: 'reviewer-agent@example.test', name: 'Reviewer agent', agent: true, actsFor: reviewer.email, businessAgentId: reviewerAgent })
    const review = createProtocol({
      fetch: c.fetch, origin: h.origin, surface, signer,
      person: { email: reviewer.email, sub: reviewer.id, cookie: signedIn.cookie }, business, consent: randomUUID(), agentId: reviewerAgent, seq: 0, revision: 0, points: [],
    })
    await c.adopt(autonomousPolicy())
    const nameOfTool = 'lodge.events.list'
    const call = (args, options) => c.tool(nameOfTool, args, options)
    const list = async (args, options) => {
      const answer = await call(args, options)
      assert.equal(answer.status, 200)
      assert.equal(answer.result?.isError, false, `List interviews: ${errorCode(answer)}`)
      return answer.result.structuredContent
    }
    const discovery = await c.mcp('tools/list')
    assert.ok(discovery.result.tools.some(tool => tool.name === nameOfTool))
    const { cursor } = await list({})
    assert.ok(cursor, 'Policy adoption provides a cursor before either interview is booked')
    await h.command('schedule', { interview: otherInterview.id, slot: 0 })
    assert.equal((await h.send(path, candidateForm({ start: slots[0], previousStart: '' }), cookie)).status, 409)
    assert.equal((await h.send(path, candidateForm({ start: slots[1], previousStart: '' }), cookie)).status, 303)
    assert.equal((await h.send(path, candidateForm({ start: slots[0], previousStart: '' }), cookie)).status, 409)
    await h.command('cancel-interview', { interview: otherInterview.id, reason: 'Private cancellation explanation' })
    assert.equal((await h.send(path, candidateForm({ start: slots[0], previousStart: slots[1] }), cookie)).status, 303)
    await h.command('cancel-interview', { interview: interview.id, reason: 'Private cancellation explanation' })
    await h.command('cancel-interview', { interview: interview.id, reason: 'Retry' }, h.owner, 409)

    const uri = `lodge://interview/${interview.id}`, otherUri = `lodge://interview/${otherInterview.id}`
    const result = await list({ after: cursor })
    assert.deepEqual(result.events.map(event => [event.type, event.uri, event.start, event.actor.person.name]), [
      ['interview.booked', otherUri, slots[0], name],
      ['interview.booked', uri, slots[1], 'Candidate'],
      ['interview.cancelled', otherUri, undefined, name],
      ['interview.rescheduled', uri, slots[0], 'Candidate'],
      ['interview.cancelled', uri, undefined, name],
    ])
    assert.ok(result.events.every(event => event.actor.kind === 'person' && event.actor.person.id && Number.isFinite(Date.parse(event.at))))
    assert.equal(new Set(result.events.map(event => event.id)).size, 5)
    for (const forbidden of [interview.candidateToken, alice.person.name, alice.person.email, 'Private cancellation explanation', 'Site office']) {
      assert.ok(!JSON.stringify(result).includes(forbidden))
    }
    const first = await list({ after: cursor, limit: 2 })
    assert.deepEqual(first.events, result.events.slice(0, 2))
    assert.equal(first.cursor, first.events[1].id)
    await h.restart()
    assert.deepEqual(await list({ after: first.cursor }), { events: result.events.slice(2), cursor: result.cursor })
    assert.deepEqual(await list({ after: cursor }), result, 'The same cursor replays the same stable IDs in commit order')
    assert.deepEqual(await list({ after: result.cursor }), { events: [], cursor: result.cursor })

    const reviewToken = await accessToken(review)
    const reviewerEvents = async () => (await list({ after: cursor }, { token: reviewToken })).events
    assert.deepEqual(await reviewerEvents(), [])
    for (const applicant of [alice, bob]) await h.command('assign-reviewers', { application: applicant.app.id, reviewers: [reviewer.email] })
    assert.deepEqual(await reviewerEvents(), result.events)
    await h.command('assign-reviewers', { application: alice.app.id, reviewers: [] })
    assert.deepEqual(await reviewerEvents(), result.events.filter(event => event.uri === otherUri), 'Revoking one record grant keeps the unrelated events visible to the same agent')

    const wrongBusiness = await accessToken(c, { business: 'foreign-company' })
    const foreign = await call({ after: cursor }, { token: wrongBusiness })
    assert.equal(foreign.status, 401)
    assert.equal(foreign.result, undefined)
    const eventsOnly = await accessToken(c, { scope: 'events:read' })
    assert.deepEqual((await list({ after: cursor }, { token: eventsOnly })).events, [], 'The feed cannot grant interview read scope')
    await h.command('member', { ...member, active: false })
    const revoked = await call({ after: cursor })
    assert.equal(errorCode(revoked), 'insufficient_scope')
    assert.equal(revoked.result, undefined)
    await h.command('member', { ...member, active: true })
    assert.deepEqual(await list({ after: cursor }), result, 'Reactivating the binding restores access to the retained IDs')

    await h.command('move', { application: alice.app.id, to: 'withdrawn', closeReason: 'other-offer', reason: 'Candidate withdrew' })
    assert.equal((await h.send('/api/lodge/delete-candidate', { candidate: alice.person.id, confirm: alice.person.name, reason: 'Erasure' }, h.owner)).status, 200)
    assert.deepEqual((await list({ after: cursor })).events, result.events.filter(event => event.uri === otherUri))
    assert.deepEqual((await list({ after: first.cursor })).events, [result.events[2]], 'An erased event still serves as a cursor for unrelated events')
    const retained = await h.db.prepare('SELECT uri,event FROM agent_door_events WHERE id=?').bind(first.cursor).first()
    assert.deepEqual(retained, { uri: '', event: JSON.stringify({ id: first.cursor, tombstone: true }) })
  } finally { await h.close() }
}
