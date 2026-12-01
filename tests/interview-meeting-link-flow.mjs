import assert from 'node:assert/strict'
import { itineraryFixture, parseCalendar } from './candidate-itinerary-flow.mjs'

export async function checkInterviewMeetingLink() {
  const f = await itineraryFixture(), { h, app, cookie, otherCookie, path, staff } = f
  const interview = f.interviews[0].id
  const kit = '/api/lodge/kit/' + interview, panelCalendar = '/api/lodge/download/calendar/' + interview
  const initial = 'https://video.example.test/rooms/original-interview'
  const replacement = 'https://video.example.test/rooms/replacement-interview-with-a-long-path?layout=compact&lang=en'
  const read = (route, who) => h.send(route, undefined, who)
  const saveLink = (meetingUrl, who, status) => h.command('interview-meeting-link', { interview, meetingUrl }, who, status)
  const candidateRoutes = [path, path + '/calendar.ics']
  const reviewInput = async (shareMeeting = true) => {
    const input = await f.reviewInput()
    return { ...input, sessions: input.sessions.map(s => s.interview === interview ? { ...s, location: '', shareMeeting } : s) }
  }
  try {
    const recruiterEmail = 'meeting-recruiter@example.test'
    const recruiter = await h.member(recruiterEmail, ['manager'])
    const otherManager = await h.member('other-recruiter@example.test', ['manager'])
    const reviewerEmail = 'off-panel-reviewer@example.test'
    const reviewer = await h.member(reviewerEmail, ['interviewer'])
    await h.command('hiring-team', { id: f.job.id, recruiters: [recruiterEmail] })
    await h.command('assign-reviewers', { application: app.id, reviewers: [reviewerEmail] }, recruiter)
    await saveLink(initial, reviewer, 403)
    await saveLink(initial, staff[0], 403)
    await saveLink(initial, otherManager, 404)

    const proposal = { application: app.id, planItem: f.job.plan[0].id, participants: f.panellists, slots: ['2027-03-19T16:00:00.000Z'] }
    await h.command('interview', { ...proposal, meetingUrl: 'http://video.example.test/rooms/plan' }, recruiter, 400)
    const proposed = await h.command('interview', { ...proposal, meetingUrl: 'https://video.example.test/rooms/plan' }, recruiter)
    assert.equal(proposed.meetingUrl, 'https://video.example.test/rooms/plan')
    const proposedKit = await read('/api/lodge/kit/' + proposed.id, staff[0])
    assert.equal(proposedKit.status, 200)
    assert.equal(proposedKit.value.interview.meetingUrl, undefined, 'the panel can prepare before the join link is shared')

    assert.equal((await saveLink(initial, recruiter)).meetingUrl, initial)
    const firstKit = await read(kit, staff[0])
    assert.equal(firstKit.status, 200)
    assert.equal(firstKit.value.interview.meetingUrl, initial)
    for (const route of [kit, panelCalendar]) {
      assert.equal((await read(route, reviewer)).status, 404)
      assert.equal((await read(route, otherManager)).status, 404)
      assert.equal((await read(route, cookie)).status, 403)
    }
    const reviewerView = await h.state(reviewer)
    assert.ok(reviewerView.interviews.some(iv => iv.id === interview), 'the reviewer can see this application')
    assert.ok(!JSON.stringify(reviewerView).includes(initial), 'viewing the application grants no access to the meeting')
    const offerToCover = await h.command('interview-reply', { interview, answer: 'can-cover' }, reviewer)
    assert.equal(offerToCover.meetingUrl, undefined)

    for (const route of candidateRoutes) assert.equal((await read(route, cookie)).status, 404)
    await h.command('candidate-itinerary-review', await reviewInput(false))
    for (const route of candidateRoutes) {
      const unshared = await read(route, cookie)
      assert.equal(unshared.status, 200)
      assert.ok(!unshared.text.includes(initial), 'sharing the session alone does not share its link')
    }
    await h.command('candidate-itinerary-review', await reviewInput())
    assert.ok((await read(path, cookie)).text.includes(`href="${initial}"`))
    assert.equal(parseCalendar((await read(candidateRoutes[1], cookie)).text)[0]['CONFERENCE;VALUE=URI'], initial)

    const staleReview = await reviewInput()
    for (const url of ['http://video.example.test/old', 'javascript:void(0)', '//video.example.test/relative', 'https://', 'https://person@video.example.test/room', 'https://video.example.test/room\r\nDESCRIPTION:extra']) {
      await saveLink(url, recruiter, 400)
    }
    assert.equal((await f.settings()).source, staleReview.source, 'invalid writes leave the review current')
    await saveLink(replacement, recruiter)
    const latestKit = await read(kit, staff[1])
    assert.equal(latestKit.status, 200)
    assert.equal(latestKit.value.interview.meetingUrl, replacement)
    const panel = await read(panelCalendar, staff[0]), [panelEvent] = parseCalendar(panel.text)
    assert.equal(panel.status, 200)
    assert.equal(panelEvent['CONFERENCE;VALUE=URI'], replacement)
    assert.ok(panelEvent.DESCRIPTION.includes(replacement))
    assert.ok(panelEvent.URL.endsWith('/app?kit=' + interview))
    assert.ok(!panel.text.includes(initial))

    for (const route of candidateRoutes) assert.equal((await read(route, cookie)).status, 404)
    await h.command('candidate-itinerary-review', staleReview, h.owner, 409)
    await h.command('candidate-itinerary-review', await reviewInput())
    const latestPage = await read(path, cookie)
    assert.equal(latestPage.status, 200)
    assert.ok(latestPage.text.includes(`href="${replacement.replace('&', '&amp;')}"`), 'current join link is safely rendered as HTML')
    assert.ok(!latestPage.text.includes(initial))
    const candidate = await read(candidateRoutes[1], cookie), [candidateEvent] = parseCalendar(candidate.text)
    assert.equal(candidate.status, 200)
    assert.equal(candidateEvent['CONFERENCE;VALUE=URI'], replacement)
    assert.ok(!candidate.text.includes(initial))
    for (const route of candidateRoutes) assert.equal((await read(route, otherCookie)).status, 404)

    await h.command('cancel-interview', { interview, reason: 'Synthetic cancellation' }, recruiter)
    await saveLink(initial, recruiter, 409)
    assert.equal((await read(kit, staff[0])).status, 404)
    assert.equal((await read(panelCalendar, staff[0])).status, 409)
    for (const route of candidateRoutes) assert.equal((await read(route, cookie)).status, 404)
    assert.equal((await f.settings()).sessions.find(iv => iv.id === interview).meetingUrl, undefined)
    await h.command('candidate-itinerary-review', await reviewInput(), h.owner, 409)
    await h.command('candidate-itinerary-review', await reviewInput(false))
    const cancelledPage = await read(path, cookie)
    assert.equal(cancelledPage.status, 200)
    assert.match(cancelledPage.text, /Canceled/)
    assert.ok(!cancelledPage.text.includes('Join video interview'))
    const [cancelledEvent] = parseCalendar((await read(candidateRoutes[1], cookie)).text)
    assert.equal(cancelledEvent.STATUS, 'CANCELLED')
    assert.equal(cancelledEvent['CONFERENCE;VALUE=URI'], undefined)
    assert.ok(!cancelledEvent.DESCRIPTION.includes(replacement))
    assert.equal(f.outbound(), 0, 'no conferencing provider was contacted')
  } finally { await h.close() }
}
