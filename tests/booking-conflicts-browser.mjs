import assert from 'node:assert/strict'
import { declareRoom } from './booking-conflicts-flow.mjs'
import { session } from './browser-journey.mjs'
import { browserWidths } from './browser-widths.mjs'
import { careersJob } from './careers-driver.mjs'

export async function bookingConflictsPage(browser, { root, origin, run, ownerEmail }) {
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
    const owner = await session(browser, root, origin, 'owner', width), { page } = owner
    try {
      await page.goto(origin + '/app?application=' + applicant.id)
      await page.getByRole('tab', { name: 'Interviews', exact: true }).click()
      await page.getByText('Plan an interview', { exact: true }).click()
      await page.getByLabel('Interview', { exact: true }).selectOption(job.plan[0].id)
      await page.getByLabel('Interviewers (emails, comma separated)', { exact: true }).fill(ownerEmail)
      const local = start => page.evaluate(start => {
        const time = new Date(start)
        return new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      }, start)
      await page.getByLabel(/^Proposed time 1/).fill(await local('2099-01-05T15:15:00.000Z'))
      const next = width === 1440 ? '2099-01-05T15:30:00.000Z' : '2099-01-05T17:00:00.000Z'
      await page.getByLabel(/^Proposed time 2/).fill(await local(next))
      await page.getByLabel('Room', { exact: true }).selectOption('North room')
      await page.getByRole('button', { name: 'Propose interview', exact: true }).click()
      const reasons = page.getByRole('list', { name: 'Booking conflicts' }).first()
      await reasons.getByText('Room North room already has a Lodge booking', { exact: true }).waitFor()
      await reasons.getByText(`Panellist ${ownerEmail} already has a Lodge booking`, { exact: true }).waitFor()
      const confirmed = page.getByLabel('Confirmed time', { exact: true })
      assert.deepEqual(await confirmed.locator('option').evaluateAll(options => options.map(option => option.value)), ['', '1'])
      await confirmed.selectOption('1')
      await page.getByRole('button', { name: 'Schedule', exact: true }).click()
      await page.getByRole('link', { name: 'Download calendar invitation (.ics)' }).waitFor()
    } finally { await owner.context.close() }
  }
}
