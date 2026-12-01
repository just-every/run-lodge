import assert from 'node:assert/strict'
import { candidateFixture, candidateForm } from './candidate-driver.mjs'
import { careersJob } from './careers-driver.mjs'

export async function declareRoom(run, vacancy, email) {
  await run('interviewer-pool', {
    vacancy, version: 0, name: 'Interview rooms',
    members: [{ email, qualifications: [], timezone: 'UTC', dailyCap: 4, breakMinutes: 0,
      workStart: '08:00', workEnd: '18:00', weekdays: [1, 2, 3, 4, 5], availability: [], evidence: 'Staff declaration' }],
    rooms: [{ name: 'North room', availability: [], busy: [], evidence: 'Staff declaration' }],
  })
}

export async function checkBookingConflicts(t) {
  const { h, job, alice, bob, bobCookie } = await candidateFixture()
  t.after(() => h.close())
  const first = 'first-panel@example.test', second = 'second-panel@example.test'
  const firstPanel = await h.member(first, ['interviewer']), secondPanel = await h.member(second, ['interviewer'])
  const managerAddress = 'booking-manager@example.test'
  const manager = await h.member(managerAddress, ['manager'])
  await h.command('hiring-team', { id: job.id, coordinators: [managerAddress] })
  await declareRoom(h.command, job.id, second)
  const hiddenJob = await careersJob(h.command, 'Confidential scheduling role')
  const hiddenApp = await h.command('apply', { candidate: alice.person.id, vacancy: hiddenJob.id, source: 'Existing applicant' })
  await h.command('vacancy-privacy', { id: hiddenJob.id, confidential: true })

  const base = new Date(Date.now() + 7 * 86400000)
  base.setUTCHours(15, 0, 0, 0)
  const time = minutes => new Date(base.getTime() + minutes * 60000).toISOString()
  const propose = (application, participants, slots, fields = {}, vacancy = job) =>
    h.command('interview', { application, planItem: vacancy.plan[0].id, participants, slots, durationMinutes: 30, ...fields })
  const schedule = (interview, slot = 0) => h.send('/api/lodge/command/schedule', { interview: interview.id, slot }, manager)
  const view = async (interview, cookie = manager) => (await h.state(cookie)).interviews.find(iv => iv.id === interview.id)
  const book = (path, start) => h.send(path, candidateForm({ start, previousStart: '' }), bobCookie)

  await h.command('interview', { application: bob.app.id, planItem: job.plan[0].id, participants: [second], slots: [time(10)], room: 'Undeclared room' }, manager, 400)
  const booking = await propose(hiddenApp.id, [first], [time(0)], { location: 'North room' }, hiddenJob)
  const sameCandidate = await propose(alice.app.id, [second], [time(10), time(30)])
  const samePanellist = await propose(bob.app.id, [first], [time(-15)])
  const sameRoom = await propose(bob.app.id, [second], [time(10), time(30)], { room: 'North room' })
  const path = bob.path + '/interviews/' + sameRoom.id
  await h.command('availability', { interview: sameRoom.id, slots: [0, 1] }, secondPanel)
  await h.command('interview-self-scheduling', { interview: sameRoom.id, enabled: true })
  assert.ok((await h.send(path, undefined, bobCookie)).text.includes(time(10)))
  assert.deepEqual((await view(sameRoom)).slotConflicts, [[], []])
  await h.command('schedule', { interview: booking.id, slot: 0 })
  assert.equal(await view(booking), undefined, 'the competing interview stays outside staff scope')
  assert.deepEqual((await view(sameCandidate)).slotConflicts, [['The candidate already has a Lodge booking'], []])
  assert.deepEqual((await view(samePanellist)).slotConflicts, [[`Panellist ${first} already has a Lodge booking`]])
  assert.deepEqual((await view(sameRoom)).slotConflicts, [['Room North room already has a Lodge booking'], []])
  assert.equal((await view(samePanellist, firstPanel)).slotConflicts, undefined)
  for (const [interview, reason] of [[sameCandidate, /candidate/], [samePanellist, /Panellist/], [sameRoom, /Room North room/]]) {
    const refused = await schedule(interview)
    assert.equal(refused.status, 409)
    assert.match(refused.value.error, reason)
    assert.equal((await view(interview)).status, 'proposed')
  }
  const offered = await h.send(path, undefined, bobCookie)
  assert.equal(offered.status, 200)
  assert.ok(!offered.text.includes(time(10)))
  assert.ok(offered.text.includes(time(30)), 'back-to-back bookings are permitted')
  assert.ok(!offered.text.includes('already has a Lodge booking'))
  assert.ok(!offered.text.includes(hiddenJob.title))
  assert.equal((await book(path, time(10))).status, 409, 'a previously offered room is rechecked on booking')
  assert.equal((await schedule(sameRoom, 1)).status, 200)
  await h.command('cancel-interview', { interview: booking.id, reason: 'Room released' })
  assert.ok(!(await view(sameCandidate)).slotConflicts.flat().some(reason => reason.includes('candidate')))

  const staffPanel = await propose(alice.app.id, [first], [time(120)])
  const competingPanel = await propose(bob.app.id, [first], [time(135)])
  const panelRace = await Promise.all([schedule(staffPanel), schedule(competingPanel)])
  assert.deepEqual(panelRace.map(r => r.status).sort(), [200, 409])
  const staffRoom = await propose(alice.app.id, [first], [time(240)], { room: 'North room' })
  const candidateRoom = await propose(bob.app.id, [second], [time(255)], { room: 'North room' })
  await h.command('availability', { interview: candidateRoom.id, slots: [0] }, secondPanel)
  await h.command('interview-self-scheduling', { interview: candidateRoom.id, enabled: true })
  const candidatePath = bob.path + '/interviews/' + candidateRoom.id
  const roomRace = await Promise.all([schedule(staffRoom), book(candidatePath, time(255))])
  assert.deepEqual(roomRace.map(r => r.status), roomRace[0].status === 200 ? [200, 409] : [409, 303])
  const { interviews } = await h.state()
  for (const pair of [[staffPanel, competingPanel], [staffRoom, candidateRoom]]) {
    assert.equal(interviews.filter(iv => pair.some(x => x.id === iv.id) && iv.status === 'scheduled').length, 1)
  }
}
