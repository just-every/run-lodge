import assert from 'node:assert/strict'
import { declareRoom } from './booking-conflicts-flow.mjs'
import { current } from './browser-journey.mjs'
import { browserWidths } from './browser-widths.mjs'
import { careersJob } from './careers-driver.mjs'

export async function bookingConflictsPage({ context, origin, run }) {
  const { actor, business } = await current(context, origin)
  const ownerEmail = actor.email
  const wallClock = new Intl.DateTimeFormat('en-US', { timeZone: business.timeZone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const local = start => {
    const { year, month, day, hour, minute } = Object.fromEntries(wallClock.formatToParts(new Date(start)).map(({ type, value }) => [type, value]))
    return `${year}-${month}-${day}T${hour}:${minute}`
  }
  const job = await careersJob((op, body) => {
    if (op === 'vacancy') return run(op, { ...body, manager: ownerEmail })
    if (op === 'request-vacancy-approval') return run(op, { ...body, approver: ownerEmail })
    return run(op, body)
  }, 'Booking conflict workspace proof')
  await declareRoom(run, job.id, ownerEmail)
  const candidate = async (name, email) => (await run('candidate', { vacancy: job.id, name, email, source: 'Browser proof', consentBasis: 'application' })).application
  const booked = await candidate('Booked applicant', 'booked-applicant@example.test')
  const first = await run('interview', { application: booked.id, planItem: job.plan[0].id, participants: [ownerEmail],
    slots: ['2099-01-05T15:00:00.000Z'], durationMinutes: 30, room: 'North room' })
  await run('schedule', { interview: first.id, slot: 0 })

  for (const width of browserWidths) {
    const applicant = await candidate('Applicant awaiting booking', `booking-${width}@example.test`)
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto(origin + '/app?application=' + applicant.id)
      await page.getByRole('tab', { name: 'Interviews', exact: true }).click()
      await page.getByText('Plan an interview', { exact: true }).click()
      await page.locator('select[name="planItem"]').selectOption(job.plan[0].id)
      await page.getByLabel('Interviewers (emails, comma separated)', { exact: true }).fill(ownerEmail)
      await page.getByLabel(/^Proposed time 1/).fill(local('2099-01-05T15:15:00.000Z'))
      const next = width === 1440 ? '2099-01-05T15:30:00.000Z' : '2099-01-05T17:00:00.000Z'
      await page.getByLabel(/^Proposed time 2/).fill(local(next))
      await page.locator('select[name="room"]').selectOption('North room')
      const [proposed] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/command/interview')),
        page.getByRole('button', { name: 'Propose interview', exact: true }).click(),
      ])
      assert.equal(proposed.status(), 200)
      const reasons = page.getByRole('list', { name: 'Booking conflicts' }).first()
      await reasons.getByText('Room North room already has a Lodge booking', { exact: true }).waitFor()
      await reasons.getByText(`Panellist ${ownerEmail} already has a Lodge booking`, { exact: true }).waitFor()
      const confirmed = page.getByLabel('Confirmed time')
      assert.deepEqual(await confirmed.locator('option').evaluateAll(options => options.map(option => option.value)), ['', '1'])
      await confirmed.selectOption('1')
      await page.getByRole('button', { name: 'Schedule', exact: true }).click()
      await page.getByRole('link', { name: 'Download calendar invitation (.ics)' }).waitFor()
    } finally { await page.close() }
  }
}
