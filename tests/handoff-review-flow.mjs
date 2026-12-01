import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { businessHarness } from './harness.mjs'
import { handoffAddress, handoffJob } from './handoff-exception-flow.mjs'

export async function checkHandoffReview() {
  const h = await businessHarness()
  try {
    const { command, send, state } = h
    const owner = (await state()).actor.email, managerEmail = handoffAddress('packet-manager')
    const manager = await h.member(managerEmail, ['manager'], 'Handoff manager')
    const otherManager = await h.member(handoffAddress('packet-other'), ['manager'], 'Unrelated manager')
    const agent = await h.member(handoffAddress('packet-agent'), [], 'Handoff agent', { agent: true, actsFor: managerEmail })
    const { job, offers: [signed, unsigned, declined], people: [{ candidate }], original } = await handoffJob(command, owner, managerEmail)
    await command('offer-outcome', { id: declined.id, outcome: 'declined', reason: 'Candidate declined' })
    await command('handoff-policy', { vacancy: job.id, fields: ['phone'] })
    const preview = (offer, cookie = manager) => send('/api/lodge/handoff-review/' + offer.id, undefined, cookie)
    const authorize = (offer, version, cookie = manager) => send('/api/lodge/command/handoff-authorize', { id: offer.id, version }, cookie)
    const mapping = (version, mappings) => send('/api/lodge/command/handoff-mappings', { id: signed.id, version, mappings }, manager)
    const file = version => '/api/lodge/download/hr-packet/' + signed.id + '/' + version

    const initial = await preview(signed)
    assert.equal(initial.status, 200, initial.text)
    assert.deepEqual(initial.value.employee, {
      name: candidate.name, email: candidate.email, title: signed.title, location: signed.location, employmentType: signed.employmentType,
      workMode: job.workMode, department: '', manager: managerEmail, phone: '', pay: signed.salary, startDate: signed.startDate,
    })
    assert.equal(initial.value.signature.kind, 'outside')
    assert.equal(initial.value.signature.providerVerified, false)
    assert.equal(initial.value.signature.artifacts[0].sha256, createHash('sha256').update(original).digest('hex'))
    assert.deepEqual(initial.value.mappings.filter(field => field.missing).map(field => field.key), ['department', 'phone'])
    assert.equal((await authorize(signed, initial.value.version)).status, 409, 'unresolved mappings block authorization')
    assert.equal((await mapping(initial.value.version, { salary: '1' })).status, 400, 'mappings cannot change the legal terms')
    assert.equal((await preview(signed, otherManager)).status, 404)
    assert.equal((await preview(signed, agent)).status, 404)
    assert.equal((await authorize(signed, initial.value.version, agent)).status, 403)
    assert.ok((await state(manager)).handoffReviews.offers.includes(signed.id))
    assert.deepEqual((await state(otherManager)).handoffReviews.offers, [])
    assert.equal((await preview(declined)).status, 409)
    const unsignedReview = await preview(unsigned)
    const refused = await authorize(unsigned, unsignedReview.value.version)
    assert.equal(refused.status, 409)
    assert.match(refused.value.error, /unsigned/)

    const mapped = await mapping(initial.value.version, { department: 'Field operations', phone: '+1 303 555 0106' })
    assert.equal(mapped.status, 200, mapped.text)
    const { value: review } = await preview(signed)
    assert.deepEqual(review.blockers, [])
    assert.equal(review.employee.department, 'Field operations')
    assert.equal(review.employee.phone, '+1 303 555 0106')
    assert.equal((await authorize(signed, initial.value.version)).status, 409, 'authorization uses the exact current preview')
    assert.equal((await send(file(review.version), undefined, manager)).status, 409, 'preview alone cannot be downloaded as Ready for HR')

    const [authorized, concurrent] = await Promise.all([authorize(signed, review.version), authorize(signed, review.version)])
    assert.equal(authorized.status, 200, authorized.text)
    const packet = authorized.value
    assert.equal(concurrent.status, 200, concurrent.text)
    assert.deepEqual(concurrent.value, packet)
    assert.deepEqual([packet.status, packet.version, packet.handoffKey, packet.authorizedBy], ['Ready for HR', review.version, signed.id, managerEmail])
    assert.deepEqual([packet.complete, packet.employeeCreated, packet.destinationReadback], [false, false, 'unknown'])
    assert.deepEqual(packet.employee, review.employee)
    assert.deepEqual(packet.signature, review.signature)
    assert.deepEqual((await authorize(signed, review.version)).value, packet)
    assert.deepEqual((await preview(signed)).value.packet, packet)
    assert.deepEqual((await state(manager)).handoffReviews.packets, [packet])
    assert.equal((await state(otherManager)).handoffReviews.packets.length, 0)
    assert.equal((await send(file(review.version), undefined, otherManager)).status, 404)
    const downloaded = await send(file(review.version), undefined, manager)
    assert.equal(downloaded.status, 200, downloaded.text)
    assert.equal(downloaded.value.version, packet.version)
    assert.deepEqual(Buffer.from(downloaded.value.signature.artifacts[0].base64, 'base64'), original)
    assert.equal((await h.db.prepare("SELECT count(*) AS total FROM l_records WHERE kind='audit' AND json_extract(value, '$.action')='handoff-authorized'").first()).total, 1)

    // Accepted offers are immutable through the app. Simulate an older or inconsistent stored
    // record to prove the HTTP workflow rechecks both current approval and the signature binding.
    await h.db.prepare("UPDATE l_records SET value=json_set(value,'$.startDate',?), revision=? WHERE kind='offer' AND id=?")
      .bind('2037-12-08', 'changed-terms-in-test', signed.id).run()
    const stale = await preview(signed)
    assert.equal(stale.status, 200, stale.text)
    assert.ok(stale.value.blockers.some(issue => issue.includes('Signature terms do not match')))
    assert.equal(stale.value.packet, null)
    assert.equal((await authorize(signed, stale.value.version)).status, 409)
    assert.equal((await authorize(signed, review.version)).status, 409)
    assert.equal((await send(file(review.version), undefined, manager)).status, 409)
    const erased = await send('/api/lodge/delete-candidate', { candidate: candidate.id, confirm: candidate.name, reason: 'Test handoff erasure' }, h.owner)
    assert.equal(erased.status, 200, erased.text)
    assert.equal(erased.value.counts['handoff-packet'], 1)
    assert.equal(erased.value.counts['handoff-mapping'], 1)
    assert.equal((await preview(signed)).status, 404)
  } finally { await h.close() }
}
