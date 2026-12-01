import assert from 'node:assert/strict'
import { browserWidths } from './browser-widths.mjs'
import { session, current } from './browser-journey.mjs'
import { iconTooltips } from './icon-tooltips.mjs'
import { RANGE, RUBRIC } from './hiring-fixture.mjs'
import { readDevKey, signInAs } from '../src/modules/operator-auth/dev/sign-in-as.mjs'

/** The native Settings and application doors, including reviewed substitute application. */
export async function interviewDayPage(browser, { root, origin, run, evidence, ownerEmail }) {
  const address = n => ['synthetic-lodge-day-' + n, 'example.test'].join('@')
  const members = [address(1), address(2)]
  for (const [i, email] of members.entries()) await run('member', { email, roles: ['interviewer'], name: ['Synthetic East', 'Synthetic West'][i] })
  let job = await run('vacancy', { title: 'Synthetic interview-day role', location: 'New York', headcount: 1, compensation: RANGE, manager: ownerEmail })
  await run('rubric', { id: job.id, criteria: RUBRIC })
  job = await run('interview-plan', { id: job.id, plan: ['Safety session', 'Work session', 'Team session'].map(name => ({ name, stageName: 'Interview', durationMinutes: 30 })) })
  const approval = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
  await run('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Synthetic proof' })
  await run('publish', { id: job.id })
  for (const width of browserWidths) {
    const app = (await run('candidate', { vacancy: job.id, name: 'Synthetic interview-day applicant ' + width, email: address(width), source: 'Careers page', consentBasis: 'application' })).application
    const owner = await session(browser, root, origin, 'owner', width), { page } = owner, errors = []
    let candidate, panellist
    page.on('pageerror', e => errors.push(e.message))
    const fits = async () => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'interview day fits ' + width); await iconTooltips(page) }
    try {
      await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Interviewer pool settings' })
      await settings.getByLabel('Configure job').selectOption(job.id)
      if (width === 1440 || !(await settings.locator('[name="poolName"]').inputValue())) {
        await settings.getByLabel('Pool name', { exact: true }).fill('Declared safety pool')
        await settings.getByRole('button', { name: 'Add pool member', exact: true }).click()
        for (let i = 0; i < 2; i++) {
          const field = name => settings.locator('[name="' + name + i + '"]')
          await field('member').selectOption(members[i])
          await field('qualifications').fill('safety')
          await field('zone').fill(i ? 'America/Los_Angeles' : 'America/New_York')
          await field('cap').fill('2')
          await field('break').fill('15')
          await field('workStart').fill(i ? '07:00' : '09:00')
          await field('availability').fill(i ? '2027-03-15T07:00, 2027-03-15T14:00' : '2027-03-15T10:00, 2027-03-15T17:00')
          await field('evidence').fill('Employer recorded availability and safety qualification')
        }
        await settings.locator('[name="room0"]').fill('North room')
        await settings.locator('[name="roomAvailability0"]').fill('2027-03-15T10:00, 2027-03-15T17:00')
        await settings.locator('[name="roomEvidence0"]').fill('Employer declared room availability')
        await settings.getByRole('button', { name: 'Save declared pool', exact: true }).click()
        await page.getByText('Saved.', { exact: true }).waitFor()
      }
      await fits()
      await page.screenshot({ path: evidence + '/interview-pool-settings-' + width + '.png', fullPage: true })
      await page.goto(origin + '/app?application=' + app.id)
      await page.getByRole('tab', { name: 'Interviews', exact: true }).click()
      const planner = page.getByRole('region', { name: 'Interview day planner' })
      await planner.getByText('Build draft alternatives', { exact: true }).click()
      await planner.getByLabel('Candidate time zone', { exact: true }).fill('America/New_York')
      await planner.locator('[name="candidateAvailability"]').fill('2027-03-15T10:00, 2027-03-15T17:00')
      for (let i = 0; i < 3; i++) {
        await planner.locator('[name="requires' + i + '"]').fill('safety')
        await planner.locator('[name="required' + i + '"]').fill(i < 2 ? members[i] : '')
        await planner.locator('[name="starts' + i + '"]').fill('2027-03-15T' + [10, 11, 12][i] + ':00')
        await planner.locator('[name="useRoom' + i + '"]').selectOption('North room')
      }
      await planner.getByRole('button', { name: 'Find draft panels', exact: true }).click()
      const draft = planner.getByRole('article', { name: 'Draft alternatives' }).last()
      await draft.getByText('Awaiting human review', { exact: true }).waitFor()
      if (width === 1440) {
        assert.equal(await draft.getByRole('region', { name: /^Alternative / }).count(), 2)
        assert.ok((await draft.innerText()).includes('8:00 a.m. PDT'), 'Pacific participant sees the correct daylight-saving time')
        assert.ok((await planner.innerText()).includes('Provider and resource availability unverified'))
      }
      await fits()
      await page.screenshot({ path: evidence + '/interview-day-alternatives-' + width + '.png', fullPage: true })
      const before = await current(owner.context, origin)
      await draft.getByRole('button', { name: 'Review draft alternative 1', exact: true }).click()
      await draft.getByText('Draft reviewed', { exact: true }).waitFor()
      if (width === 1440) {
        const after = await current(owner.context, origin)
        assert.deepEqual(after.interviews, before.interviews)
        assert.deepEqual(after.scorecards, before.scorecards)
        assert.deepEqual(after.applications.find(a => a.id === app.id), before.applications.find(a => a.id === app.id))
        assert.ok((await draft.innerText()).includes('No production changes were applied'))
      }
      await fits()
      await page.screenshot({ path: evidence + '/interview-day-reviewed-' + width + '.png', fullPage: true })

      const scheduled = await run('interview', { application: app.id, planItem: job.plan[0].id, participants: [members[0]], slots: ['2027-03-16T14:00:00Z'], location: 'North room' })
      await run('schedule', { interview: scheduled.id, slot: 0 })
      await page.goto(origin + '/app?application=' + app.id)
      await page.getByRole('tab', { name: 'Interviews', exact: true }).click()
      const substitute = planner.locator('details').filter({ has: page.locator('summary', { hasText: /^Find a substitute for Safety session/ }) })
      await substitute.locator('summary').click()
      await substitute.getByLabel('Outgoing panellist').selectOption(members[0])
      await substitute.getByLabel('Candidate time zone').fill('America/New_York')
      await substitute.getByLabel('Required qualifications (comma separated)').fill('safety')
      await substitute.locator('[name="candidateAvailability"]').fill('2027-03-15T10:00, 2027-03-15T17:00')
      await substitute.locator('[name="starts"]').fill('2027-03-15T10:00\n2027-03-15T11:00')
      await substitute.getByRole('button', { name: 'Find substitutes', exact: true }).click()
      const replacement = planner.getByRole('article', { name: 'Draft alternatives' }).filter({ hasText: 'Replacing Synthetic East' }).first()
      await replacement.getByText('Awaiting human review', { exact: true }).waitFor()
      await replacement.getByText('Times to offer', { exact: false }).waitFor()
      await replacement.getByRole('button', { name: 'Review draft alternative 1', exact: true }).click()
      const apply = replacement.getByRole('button', { name: 'Apply substitute and offer new times', exact: true })
      await apply.waitFor()
      assert.equal((await current(owner.context, origin)).interviews.find(iv => iv.id === scheduled.id).status, 'scheduled')
      await apply.click()
      await replacement.getByText('Substitute applied', { exact: true }).waitFor()
      const pending = page.getByRole('article').filter({ has: page.getByText('Awaiting candidate rebooking', { exact: true }) })
        .filter({ has: page.getByRole('link', { name: 'Open interview kit', exact: true }).and(page.locator(`[href="/app?kit=${scheduled.id}"]`)) })
      await pending.getByRole('link', { name: 'Candidate sign-in', exact: true }).waitFor()
      const updated = (await current(owner.context, origin)).interviews.find(iv => iv.id === scheduled.id)
      assert.deepEqual(updated.participants, [members[1]])
      assert.equal(updated.rebooking.pending, true)
      if (width === browserWidths[0]) {
        const invite = await owner.context.request.post(origin + '/api/lodge/invite', { headers: { origin }, data: { email: members[1] } })
        assert.equal(invite.status(), 200)
      }
      panellist = await session(browser, root, origin, members[1], width)
      await panellist.page.goto(origin + '/app?kit=' + scheduled.id)
      await panellist.page.getByRole('heading', { name: 'Interview kit: Safety session', exact: true }).waitFor()
      await panellist.page.getByRole('button', { name: 'Save scorecard', exact: true }).waitFor()
      await fits()
      await page.screenshot({ path: evidence + '/interview-day-substitute-' + width + '.png', fullPage: true })
      if (width === 1440) {
        const revise = planner.getByText(/^Revise rebooking times for Safety session/)
        await revise.click()
        const form = revise.locator('..')
        assert.equal(await form.getByLabel('Panel for the new offer').inputValue(), 'keep')
        await form.locator('[name="starts"]').fill('2027-03-15T13:00')
        await form.getByRole('button', { name: 'Find rebooking options', exact: true }).click()
        const revised = planner.getByRole('article', { name: 'Draft alternatives' }).filter({ hasText: 'Keeping the current panel' })
        await revised.getByRole('button', { name: 'Review draft alternative 1', exact: true }).click()
        await revised.getByRole('button', { name: 'Offer revised times', exact: true }).click()
        await revised.getByText('New times offered', { exact: true }).waitFor()
        const refreshed = (await current(owner.context, origin)).interviews.find(iv => iv.id === scheduled.id)
        assert.deepEqual(refreshed.participants, updated.participants)
        assert.deepEqual(refreshed.slots, ['2027-03-15T17:00:00.000Z'])
      }
      const email = address(width), interviewPath = '/candidate/interviews/' + scheduled.id
      const invitation = await owner.context.request.post(origin + '/auth/invite', { headers: { origin }, data: { email, displayName: 'Synthetic interview-day applicant', role: 'member', returnTo: '/candidate' } })
      assert.equal(invitation.status(), 202)
      const login = await signInAs({ origin, key: await readDevKey(root), as: email, returnTo: '/candidate' })
      candidate = await browser.newContext({ viewport: { width, height: 1000 } })
      await candidate.addCookies(login.cookies.map(cookie => ({ ...cookie, url: origin })))
      const bookingPage = await candidate.newPage()
      await bookingPage.goto(origin + '/candidate')
      await bookingPage.locator(`a[href="${interviewPath}"]`).click()
      const chosen = width === 1440 ? '2027-03-15T17:00:00.000Z' : '2027-03-15T14:00:00.000Z'
      await bookingPage.getByLabel('Interview time', { exact: true }).selectOption(chosen)
      await bookingPage.getByRole('button', { name: 'Rebook interview', exact: true }).click()
      await bookingPage.getByRole('status').getByText(/Booked:/).waitFor()
      assert.equal(new URL(bookingPage.url()).pathname, interviewPath)
      assert.equal((await current(owner.context, origin)).interviews.find(iv => iv.id === scheduled.id).start, chosen)
      assert.ok(await bookingPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await bookingPage.screenshot({ path: evidence + '/interview-day-rebooked-' + width + '.png', fullPage: true })
      assert.deepEqual(errors, [])
    } catch (e) {
      await page.screenshot({ path: evidence + '/interview-day-failure-' + width + '.png', fullPage: true })
      throw e
    } finally { await candidate?.close(); await panellist?.context.close(); await owner.context.close() }
  }
}
