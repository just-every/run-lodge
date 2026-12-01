import assert from 'node:assert/strict'
import { businessHarness, harness } from './harness.mjs'
import { RANGE, RUBRIC } from './hiring-fixture.mjs'
import { candidateSession, form } from './take-home-flow.mjs'

// One native scheduling journey. Provider boundaries are counted at the network edge.
export async function checkInterviewDay(t) {
  let providerCalls = 0
  const clock = '2027-03-01T12:00:00Z'
  const h = await businessHarness({ clock, outboundService: () => { providerCalls++; return new Response('No provider authorized', { status: 503 }) } })
  t.after(() => h.close())
  const { command: cmd, state, send } = h
  const address = n => ['synthetic-lodge-' + n, 'example.test'].join('@')
  const [a, b, c, managerAddress, outsiderAddress] = [1, 2, 3, 4, 5].map(address)
  let manager = await h.member(managerAddress, ['manager'], 'Synthetic coordinator')
  const sessions = []
  for (const who of [a, b, c]) sessions.push(await h.member(who, ['interviewer'], 'Synthetic panellist ' + sessions.length))
  const outsider = await h.member(outsiderAddress, ['manager'], 'Unrelated coordinator')
  let job = await cmd('vacancy', { title: 'Synthetic interview day', location: 'New York', headcount: 1, manager: managerAddress, compensation: RANGE }, manager)
  await cmd('rubric', { id: job.id, criteria: RUBRIC }, manager)
  job = await cmd('interview-plan', { id: job.id, plan: ['Safety', 'Work review', 'Team review'].map(name => ({ name, stageName: 'Interview', durationMinutes: 30 })) }, manager)
  const approval = await cmd('request-vacancy-approval', { id: job.id, approver: h.owner ? (await state()).actor.email : '' }, manager)
  await cmd('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Reviewed native fixture' })
  job = await cmd('publish', { id: job.id }, manager)
  const added = await cmd('candidate', { vacancy: job.id, name: 'Synthetic day candidate', email: address(6), source: 'Employer referral', consentBasis: 'application' }, manager)
  const app = added.application
  const range = (start, end) => ({ start, end })
  const available = [range('2027-03-15T08:00:00Z', '2027-03-15T23:00:00Z')]
  const poolInput = { vacancy: job.id, version: 0, name: 'Declared safety pool', members: [a, b, c].map((email, i) => ({ email, qualifications: ['safety'], timezone: i === 1 ? 'America/Los_Angeles' : 'America/New_York', dailyCap: i === 2 ? 1 : 2, breakMinutes: 15, weekdays: [1, 2, 3, 4, 5], workStart: i === 1 ? '07:00' : '09:00', workEnd: '17:00', availability: available, evidence: 'Employer recorded qualification and availability' })), rooms: [{ name: 'North room', availability: available, busy: [], evidence: 'Employer room declaration' }] }
  const pool = await cmd('interviewer-pool', poolInput, manager)
  assert.equal((await send('/api/lodge/command/interviewer-pool', poolInput, outsider)).status, 403)
  assert.equal((await send('/api/lodge/command/interviewer-pool', poolInput, sessions[0])).status, 403)
  const input = { application: app.id, poolVersion: pool.version, candidateTimezone: 'America/New_York', candidateAvailability: available, candidateBreakMinutes: 15, sessions: job.plan.map((p, i) => ({ planItem: p.id, starts: ['2027-03-15T' + [14, 15, 16][i] + ':00:00Z'], qualifications: ['safety'], required: i === 0 ? [a] : i === 1 ? [b] : [], optional: [c], size: 1, room: 'North room' })) }
  const create = (body = input, cookie = manager) => cmd('interview-day', body, cookie)
  const review = (draft, cookie = manager) => send('/api/lodge/command/interview-day-review', { id: draft.id, fingerprint: draft.fingerprint, alternative: 0 }, cookie)
  const production = async () => (await h.db.prepare("SELECT kind,id,value FROM l_records WHERE kind IN ('interview','scorecard','application','notification') ORDER BY kind,id").all()).results
  // Preserve a real production interview and independent draft scorecard, not just empty arrays.
  const interview = await cmd('interview', { application: app.id, planItem: job.plan[0].id, participants: [a], slots: ['2027-03-16T14:00:00Z'], durationMinutes: 45, location: 'North room' }, manager)
  await cmd('schedule', { interview: interview.id, slot: 0 }, manager)
  await cmd('scorecard', { application: app.id, interview: interview.id, ratings: {}, evidence: {}, submit: false }, sessions[0])
  const before = await production(), callsBefore = providerCalls
  const feasible = await create()
  assert.equal(feasible.alternatives.length, 2)
  // Expected sets are independently enumerated: compulsory A, compulsory B, then either A or B.
  assert.deepEqual(feasible.alternatives.map(day => day.map(s => s.participants)), [[[a, c], [b], [a]], [[a, c], [b], [b]]])
  assert.deepEqual(feasible.alternatives[0].map(s => s.omitted), [[], [c], [c]])
  const mandatoryLater = await create({ ...input, sessions: input.sessions.map((session, i) => ({ ...session, required: i === 2 ? [c] : session.required, optional: i === 2 ? [] : [c] })) })
  assert.equal(mandatoryLater.alternatives.length, 1, 'earlier optional attendance must not consume a later required participant cap')
  assert.deepEqual(mandatoryLater.alternatives[0].map(s => s.participants), [[a], [b], [c]])
  assert.deepEqual(mandatoryLater.alternatives[0].map(s => s.omitted), [[c], [c], []])
  const adjacent = await create({ ...input, candidateAvailability: [range('2027-03-15T14:00:00Z', '2027-03-15T14:15:00Z'), range('2027-03-15T14:15:00Z', '2027-03-15T18:00:00Z')] })
  assert.equal(adjacent.alternatives.length, 2, 'adjacent explicit availability windows form continuous availability')
  assert.equal(feasible.providerAvailability, 'unverified')
  assert.equal(feasible.resourceAvailability, 'manually-declared-unverified')
  assert.ok(feasible.conflicts.some(x => x.includes('daily cap')), 'optional caps are explained')
  assert.deepEqual((await state(sessions[1])).applications, [], 'pool declaration and draft choice grant no candidate access')
  assert.deepEqual((await state(sessions[1])).scheduling, { jobs: [], pools: [], drafts: [] })
  assert.equal((await review(feasible, outsider)).status, 404)
  assert.equal((await review(feasible, sessions[0])).status, 403)
  await h.restart()
  assert.equal((await review(feasible)).status, 200, 'current human reviews the same durable exact draft after restart')
  assert.equal((await review(feasible)).status, 409, 'replay does not apply or duplicate a review')
  assert.deepEqual(await production(), before)
  assert.equal(providerCalls, callsBefore, 'drafts and review make zero provider calls')

  const conflict = async (body, expected) => {
    const draft = await create(body)
    assert.deepEqual(draft.alternatives, [], expected + ' must prevent all panels')
    assert.ok(draft.conflicts.some(s => s.includes(expected)), JSON.stringify(draft.conflicts))
    assert.equal((await review(draft)).status, 400, 'no infeasible panel can be reviewed')
  }
  await conflict({ ...input, sessions: input.sessions.map(x => ({ ...x, qualifications: ['undeclared'] })) }, 'qualification')
  await conflict({ ...input, sessions: input.sessions.map(x => ({ ...x, required: [a], optional: [] })) }, 'daily cap')
  await conflict({ ...input, sessions: input.sessions.map((x, i) => ({ ...x, required: [a], optional: [], starts: [i === 1 ? '2027-03-15T14:35:00Z' : x.starts[0]] })), candidateBreakMinutes: 0 }, 'insufficient break')
  await conflict({ ...input, candidateAvailability: [range('2027-03-15T18:00:00Z', '2027-03-15T19:00:00Z')] }, 'candidate has no recorded availability')
  await conflict({ ...input, sessions: input.sessions.map(x => ({ ...x, starts: ['2027-03-15T11:00:00Z'] })) }, 'working hours')
  await conflict({ ...input, excluded: [a] }, 'excluded')

  let currentPool = pool
  const configure = async change => {
    currentPool = await cmd('interviewer-pool', { ...poolInput, ...change, version: currentPool.version }, manager)
    input.poolVersion = currentPool.version
  }
  const beforeConfig = await create()
  await configure({ rooms: [{ ...poolInput.rooms[0], busy: [range('2027-03-15T14:00:00Z', '2027-03-15T14:45:00Z')] }] })
  assert.equal((await review(beforeConfig)).status, 409, 'configuration revisions refuse stale human review')
  await conflict(input, 'room is unavailable')
  assert.deepEqual(currentPool.versions[0], pool.versions[0], 'declarations preserve their earlier versions')
  await configure({ members: poolInput.members.map(m => ({ ...m, availability: [range('2027-03-15T18:00:00Z', '2027-03-15T19:00:00Z')] })) })
  await conflict(input, 'has no recorded availability')
  await configure({})
  const stale = await create()
  await cmd('assign-reviewers', { application: app.id, reviewers: [a] }, manager)
  assert.equal((await review(stale)).status, 409, 'assignment changes invalidate review')
  const removal = await create()
  await cmd('member', { email: a, name: 'Synthetic panellist 0', roles: ['interviewer'], active: false })
  assert.equal((await review(removal)).status, 409, 'removed panellist invalidates review')
  const replacement = await create({ ...input, excluded: [a], sessions: input.sessions.map(x => ({ ...x, required: [], optional: [c] })) })
  assert.equal(replacement.alternatives.length, 0, 'one remaining compulsory filler cannot cover three sessions under cap two')
  await cmd('member', { email: a, name: 'Synthetic panellist 0', roles: ['interviewer'], active: true })
  const substitute = await create({ ...input, excluded: [a], sessions: input.sessions.map(x => ({ ...x, required: [], optional: [] })) })
  assert.equal(substitute.alternatives.length, 3)
  assert.deepEqual(substitute.alternatives.map(day => day.map(s => s.participants)), [[[b], [b], [c]], [[b], [c], [b]], [[c], [b], [b]]], 'a removed panellist is excluded from every feasible replacement')
  assert.equal((await review(substitute)).status, 200, 'human can review a feasible draft substitute without applying it')
  const changedAuthority = await create()
  const restricted = await cmd('permission-level', { name: 'Read only coordinator', permissions: ['contact'] })
  await cmd('job-levels', { id: job.id, members: { [managerAddress]: restricted.id } })
  assert.equal((await review(changedAuthority)).status, 403, 'current job settings authority is required')
  assert.deepEqual((await state(manager)).scheduling.drafts, [], 'revoked authority hides previous drafts')
  await cmd('job-levels', { id: job.id, members: {} })
  assert.equal((await review(changedAuthority)).status, 409, 'restored permission alone does not restore stale review')

  // DST uses actual instants and each person's local working clock, never a fixed UTC offset.
  const dstDays = [['2027-03-12', '14', false], ['2027-03-15', '13', true]]
  for (const [day, hour, expected] of dstDays) {
    const broad = [range(day + 'T08:00:00Z', day + 'T23:00:00Z')]
    await configure({ members: poolInput.members.map(m => ({ ...m, workStart: '09:00', availability: broad })), rooms: [{ ...poolInput.rooms[0], availability: broad }] })
    const draft = await create({ ...input, candidateAvailability: broad, sessions: [{ ...input.sessions[0], required: [a], optional: [], starts: [day + 'T' + hour + ':00:00Z'] }] })
    assert.equal(draft.alternatives.length > 0, true, 'New York 09:00 fits before and after US daylight saving')
    const west = await create({ ...input, candidateAvailability: broad, sessions: [{ ...input.sessions[0], required: [b], optional: [], starts: [day + 'T16:00:00Z'] }] })
    assert.equal(west.alternatives.length > 0, expected, 'Los Angeles 16:00 UTC changes from 08:00 to 09:00 after DST')
  }
  const history = await send('/api/lodge/download/vacancy/' + job.id, undefined, manager)
  assert.ok(history.value.interviewDays.some(d => d.id === feasible.id), 'authorized history includes native drafts')
  assert.equal(providerCalls, callsBefore)
  const candidateBefore = (await state()).applications.find(x => x.id === app.id)
  assert.equal(candidateBefore.status, 'active')
  assert.deepEqual(candidateBefore.reviewers, [a], 'review never replaces independent assignments')
  const revokedCookie = manager
  await cmd('member', { email: managerAddress, name: 'Synthetic coordinator', roles: ['manager'], active: false })
  assert.equal((await send('/api/lodge/state', undefined, revokedCookie)).status, 403, 'revoked native credentials cannot read any scheduling data')
  assert.equal((await review(substitute, revokedCookie)).status, 403, 'revoked native credentials cannot review a substitute')
  await cmd('member', { email: managerAddress, name: 'Synthetic coordinator', roles: ['manager'], active: true })
  manager = await h.signIn(managerAddress)
  const unchanged = await production()
  assert.deepEqual(unchanged.filter(r => r.kind !== 'application'), before.filter(r => r.kind !== 'application'), 'all draft alternatives and substitute review preserve production interviews and independent cards')
  const { createPortability, readArchive } = await import('@runeditrun/rer/modules/portability')
  const { default: policy } = await import('../scripts/installer/portability-policy.mjs')
  const service = await createPortability({ db: h.db, policy })
  const restore = async (dst) => {
    const exportId = await service.exports.create(), records = []
    try {
      while ((await service.exports.advance(exportId, { maxParts: 16 })).phase === 'building') {}
      for await (const record of readArchive(await service.exports.download(exportId))) records.push(record)
    } finally { await service.exports.abort(exportId) }
    const target = await createPortability({ db: dst.db, policy }), closing = records.at(-1), imported = await target.imports.create(records[0])
    for (const part of records.filter(r => r.kind === 'part')) await target.imports.uploadPart(imported, part.index, part)
    await target.imports.finalize(imported, { contentHash: closing.contentHash, archiveHash: closing.archiveHash })
  }
  const dst = await harness({ claim: false, clock })
  try {
    await restore(dst)
    const restoredOwner = await dst.signIn((await state()).actor.email)
    const restored = (await dst.state(restoredOwner)).scheduling.drafts.find(d => d.id === substitute.id)
    assert.equal(restored.status, 'draft')
    assert.equal(restored.stale, true, 'restored draft review must be renewed')
    assert.equal(restored.review, null)
    assert.equal((await dst.send('/api/lodge/command/interview-day-review', { id: restored.id, fingerprint: substitute.fingerprint, alternative: 0 }, restoredOwner)).status, 409)
    const restoredProduction = (await dst.db.prepare("SELECT kind,id,value FROM l_records WHERE kind IN ('interview','scorecard') ORDER BY kind,id").all()).results
    assert.deepEqual(restoredProduction, before.filter(r => ['interview', 'scorecard'].includes(r.kind)), 'restore preserves independent production records without applying any draft')
  } finally { await dst.close() }

  await configure({})
  await cmd('interview-reply', { interview: interview.id, answer: 'cannot-attend' }, sessions[0])
  const oldCard = await cmd('scorecard', { application: app.id, interview: interview.id, ratings: {}, evidence: {}, recommendation: 'yes', takeaways: 'Independent evidence from the original panellist', submit: true }, sessions[0])
  const newTimes = [14, 15, 16, 17].map(hour => `2027-03-15T${hour}:00:00.000Z`)
  const replacementInput = { ...input, replacement: { interview: interview.id, outgoing: a }, sessions: [{ ...input.sessions[0], starts: newTimes }] }
  const apply = (draft, cookie = manager, fingerprint = draft.fingerprint) => send('/api/lodge/command/interview-day-apply-substitute', { id: draft.id, fingerprint }, cookie)
  const readInterview = async () => (await state(manager)).interviews.find(iv => iv.id === interview.id)
  const kit = who => send('/api/lodge/kit/' + interview.id, undefined, who)
  await cmd('candidate-privacy', { id: added.candidate.id, private: true, namedPeople: [managerAddress, a, c] })
  const privatePlan = await create(replacementInput)
  assert.deepEqual(privatePlan.alternatives.map(([choice]) => choice.participants), [[c]], 'a substitute must be cleared for a private candidate before joining the panel')
  assert.match(privatePlan.conflicts.join(' '), /cannot access this application’s interview kit/)
  await cmd('candidate-privacy', { id: added.candidate.id, private: false })
  const oldPlan = await create(replacementInput)
  const differentTerms = await create({ ...replacementInput, sessions: [{ ...replacementInput.sessions[0], starts: newTimes.slice(1) }] })
  assert.deepEqual(oldPlan.alternatives.map(([choice]) => [choice.participants, choice.starts]), [[[b], newTimes], [[c], newTimes]])
  assert.equal((await apply(oldPlan)).status, 409, 'a draft cannot be applied before review')
  assert.equal((await review(oldPlan)).status, 200)
  assert.equal((await review(differentTerms)).status, 200)
  assert.equal((await apply(differentTerms, manager, oldPlan.fingerprint)).status, 409, 'approvals bind to exact times even when both drafts share the same source revisions')
  assert.deepEqual((await readInterview()).participants, [a], 'review alone leaves the original panel in place')
  assert.equal((await kit(sessions[1])).status, 404)
  await configure({})
  assert.equal((await apply(oldPlan)).status, 409, 'a pool change invalidates an already reviewed replacement')
  assert.deepEqual((await readInterview()).participants, [a])

  const fresh = await create({ ...replacementInput, poolVersion: currentPool.version })
  assert.equal((await review(fresh)).status, 200)
  assert.equal((await apply(fresh, outsider)).status, 404)
  assert.equal((await apply(fresh, sessions[0])).status, 403)
  assert.equal((await apply(fresh, manager, oldPlan.fingerprint)).status, 409)
  const applied = await apply(fresh)
  assert.equal(applied.status, 200, applied.text)
  assert.equal(applied.value.status, 'applied')
  assert.equal((await apply(fresh)).status, 409, 'an applied approval cannot be reused')
  const pending = await readInterview()
  assert.equal(pending.status, 'proposed')
  assert.equal(pending.start, null)
  assert.deepEqual(pending.participants, [b])
  assert.deepEqual(pending.slots, newTimes)
  assert.equal(pending.durationMinutes, 45)
  assert.equal(pending.location, 'North room')
  assert.equal((await send('/availability/' + interview.candidateToken)).status, 404, 'the old unsigned availability link cannot act on the new offer')
  assert.equal((await send('/api/lodge/command/schedule', { interview: interview.id, slot: 0 }, manager)).status, 409, 'staff cannot use the old scheduling command to bypass candidate choice')

  const newKit = await kit(sessions[1])
  assert.equal(newKit.status, 200, newKit.text)
  assert.equal(newKit.value.interview.id, interview.id)
  assert.ok(newKit.value.focus.length > 0)
  assert.equal(newKit.value.scorecard, null)
  assert.equal(newKit.value.feedback, null)
  assert.equal((await kit(sessions[0])).status, 404, 'independent reviewer access does not retain the old kit')
  assert.deepEqual((await state(sessions[0])).scorecards.find(card => card.id === oldCard.id), oldCard, 'the author retains their own card through the independent assignment')
  assert.equal((await state(sessions[1])).scorecards.some(card => card.id === oldCard.id), false, 'the substitute cannot read the outgoing panellist’s card before release')

  const path = '/candidate/interviews/' + interview.id
  const candidate = await candidateSession(h, address(6)), wrongCandidate = await candidateSession(h, address(7))
  assert.ok((await send('/candidate', undefined, candidate)).text.includes(path), 'invited, staff-added candidates find the offer without an application receipt')
  assert.equal((await send(path, undefined, wrongCandidate)).status, 404)
  const offer = await send(path, undefined, candidate)
  assert.equal(offer.status, 200, offer.text)
  assert.match(offer.text, /Your previous time is no longer booked/)
  assert.match(offer.text, /Rebook interview/)
  const generation = offer.text.match(/name="rebooking" value="([^"]+)"/)[1]
  const offered = page => [...page.text.matchAll(/<option value="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(offered(offer), newTimes)
  for (const who of [a, b, c]) assert.ok(!offer.text.includes(who), 'the booking page keeps panel identities private')
  const booking = (start, rebooking = generation, cookie = candidate) => send(path, form({ previousStart: '', start, rebooking }), cookie)
  assert.equal((await booking(newTimes[0], '', candidate)).status, 409, 'a stale booking form cannot pick a time from a new offer')
  assert.equal((await booking(newTimes[0], generation, wrongCandidate)).status, 404)

  const restored = await harness({ claim: false, clock })
  try {
    await restore(restored)
    const restoredOwner = await restored.signIn((await state()).actor.email)
    const restoredState = await restored.state(restoredOwner)
    assert.deepEqual(restoredState.interviews.find(iv => iv.id === interview.id), pending)
    assert.deepEqual(restoredState.scheduling.drafts.find(d => d.id === fresh.id), { ...applied.value, stale: false })
    assert.equal((await restored.send(path, undefined, candidate)).status, 401, 'source sessions do not travel with an archive')
    const restoredCandidate = await restored.signIn(address(6)), restoredOther = await restored.signIn(address(7))
    assert.equal((await restored.send(path, undefined, restoredOther)).status, 404)
    const restoredOffer = await restored.send(path, undefined, restoredCandidate)
    assert.deepEqual(offered(restoredOffer), newTimes)
    const rebooking = restoredOffer.text.match(/name="rebooking" value="([^"]+)"/)[1]
    assert.equal((await restored.send(path, form({ previousStart: '', start: newTimes[0], rebooking }), restoredCandidate)).status, 303)
    assert.equal((await restored.state(restoredOwner)).interviews.find(iv => iv.id === interview.id).start, newTimes[0])
    assert.deepEqual(await readInterview(), pending, 'rebooking in the restored installation leaves the source untouched')
  } finally { await restored.close() }

  await configure({ rooms: [] })
  assert.deepEqual(offered(await send(path, undefined, candidate)), [], 'removing the room blocks the current offer')
  const missingRoom = await create({ ...replacementInput, poolVersion: currentPool.version, replacement: { interview: interview.id, outgoing: null } })
  assert.deepEqual(missingRoom.alternatives, [], 'a revised offer still needs the declared room')
  assert.match(missingRoom.conflicts.join(' '), /declared room is unavailable/)
  await configure({})

  const other = await cmd('candidate', { vacancy: job.id, name: 'Synthetic other candidate', email: address(7), source: 'Employer referral', consentBasis: 'application' }, manager)
  const stagedRows = (await h.db.prepare('SELECT kind,id,value FROM l_records').all()).results
  assert.equal(await policy.validateStaged({ read: async () => stagedRows }), true)
  for (const changes of [{ application: other.application.id }, { durationMinutes: pending.durationMinutes + 15 }]) {
    const read = async () => stagedRows.map(row => row.kind === 'interview' && row.id === interview.id
      ? { ...row, value: JSON.stringify({ ...JSON.parse(row.value), ...changes }) } : row)
    await assert.rejects(policy.validateStaged({ read }), { code: 'lodge_staged_validation' }, 'a restored offer must match its approved interview and duration')
  }
  const occupied = await cmd('interview', { application: other.application.id, planItem: job.plan[1].id, participants: [c], slots: [newTimes[0]], location: 'North room' }, manager)
  await cmd('schedule', { interview: occupied.id, slot: 0 }, manager)
  const nearby = await cmd('interview', { application: other.application.id, planItem: job.plan[1].id, participants: [b], slots: ['2027-03-15T15:50:00Z'] }, manager)
  await cmd('schedule', { interview: nearby.id, slot: 0 }, manager)
  const occupiedCandidate = await cmd('interview', { application: app.id, planItem: job.plan[1].id, participants: [c], slots: ['2027-03-15T16:10:00Z'] }, manager)
  await cmd('schedule', { interview: occupiedCandidate.id, slot: 0 }, manager)
  const nextOffer = await send(path, undefined, candidate)
  assert.deepEqual(offered(nextOffer), [newTimes[3]], 'room, panel break and candidate conflicts remove previously approved options')
  for (const start of newTimes.slice(0, 3)) assert.equal((await booking(start)).status, 409, 'a conflicting time is also rejected on POST')
  const nextTime = '2027-03-15T18:00:00.000Z'
  assert.equal((await booking(nextTime)).status, 409, 'an unapproved time is not bookable')
  const finalConflict = await cmd('interview', { application: other.application.id, planItem: job.plan[1].id, participants: [c], slots: [newTimes[3]], location: 'North room' }, manager)
  await cmd('schedule', { interview: finalConflict.id, slot: 0 }, manager)
  assert.deepEqual(offered(await send(path, undefined, candidate)), [], 'all originally offered times are now blocked')
  const revised = await create({ ...replacementInput, poolVersion: currentPool.version, replacement: { interview: interview.id, outgoing: null }, sessions: [{ ...replacementInput.sessions[0], starts: [newTimes[3], nextTime] }] })
  assert.deepEqual(revised.alternatives.map(([choice]) => [choice.participants, choice.starts]), [[[b], [nextTime]]], 'a fresh offer can keep the confirmed replacement and omit the new conflict')
  assert.equal((await review(revised)).status, 200)
  assert.deepEqual(offered(await send(path, undefined, candidate)), [], 'review alone leaves the old offer in place')
  assert.equal((await apply(revised)).status, 200)
  const saveAvailability = rebooking => send('/api/lodge/command/availability', { interview: interview.id, slots: [0], rebooking }, sessions[1])
  assert.equal((await saveAvailability(undefined)).status, 409)
  assert.equal((await saveAvailability(pending.rebooking.id)).status, 409, 'slot indices from the previous offer cannot update the revised times')
  assert.equal((await saveAvailability(revised.id)).status, 200)
  const revisedOffer = await send(path, undefined, candidate)
  assert.deepEqual(offered(revisedOffer), [nextTime])
  const revisedGeneration = revisedOffer.text.match(/name="rebooking" value="([^"]+)"/)[1]
  assert.equal((await booking(nextTime)).status, 409, 'an old booking form cannot act on the revised offer')
  const result = await booking(nextTime, revisedGeneration)
  assert.equal(result.status, 303, result.text)
  assert.equal(result.headers.get('location'), path)
  assert.equal((await booking(nextTime, revisedGeneration)).status, 409, 'a confirmed rebooking cannot be replayed')
  assert.match((await send(path, undefined, candidate)).text, /Booked:/)
  const booked = await readInterview()
  assert.equal(booked.status, 'scheduled')
  assert.equal(booked.start, nextTime)
  assert.equal(booked.candidateBookings.at(-1).from, '2027-03-16T14:00:00.000Z')
  const invitation = await send('/api/lodge/download/calendar/' + interview.id, undefined, sessions[1])
  assert.equal(invitation.status, 200, invitation.text)
  assert.match(invitation.text, new RegExp('UID:' + interview.id + '@'))
  assert.ok(invitation.text.includes(b) && !invitation.text.includes(a))
  assert.deepEqual((await state(manager)).applications.find(x => x.id === app.id).reviewers, [a])
  await cmd('release-feedback', { application: app.id, reason: 'Reviewed prior and current panel feedback' }, manager)
  const releasedKit = await kit(sessions[1])
  assert.ok(releasedKit.value.feedback.interviews.some(group => group.cards.some(card => card.author === a && card.takeaways === oldCard.takeaways)))
  assert.equal(providerCalls, callsBefore, 'local rebooking contacts no providers')

  const nextReplacement = { ...replacementInput, poolVersion: currentPool.version, replacement: { interview: interview.id, outgoing: b }, sessions: [{ ...replacementInput.sessions[0], starts: ['2027-03-15T19:00:00Z'] }] }
  const draftBeforeConsent = await create(nextReplacement)
  assert.equal((await review(draftBeforeConsent)).status, 200)
  await cmd('transcript-consent', { interview: interview.id, participant: 'self', decision: 'declined', version: 0 }, sessions[1])
  const refused = await apply(draftBeforeConsent)
  assert.equal(refused.status, 409)
  assert.match(refused.text, /Recording decisions belong to this panel/)
  assert.equal((await send('/api/lodge/command/interview-day', nextReplacement, manager)).status, 409)
  assert.deepEqual(await readInterview(), booked, 'replacement cannot change the panel attached to recording decisions')

  await cmd('move', { application: app.id, to: 'withdrawn', closeReason: 'other-offer', reason: 'Synthetic journey completed' }, manager)
  const erase = await send('/api/lodge/delete-candidate', { candidate: added.candidate.id, confirm: added.candidate.name, reason: 'Synthetic erasure request' }, h.owner)
  assert.equal(erase.status, 200, erase.text)
  assert.ok(erase.value.counts['interview-day'] > 0)
  assert.equal((await review(feasible)).status, 404, 'erasure removes drafts and replay cannot recreate them')
  assert.equal((await send(path, undefined, candidate)).status, 404)
}
