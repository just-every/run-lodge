import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { api, current, session } from './browser-journey.mjs'
import { iconTooltips } from './icon-tooltips.mjs'

export async function referencePage(browser, { root, origin, evidence, ownerEmail }) {
  await mkdir(evidence, { recursive: true })
  if (process.env.LODGE_BROWSER_WIDTH === '390') return
  for (const width of [1440]) {
    const user = await session(browser, root, origin, 'owner', width)
    const { page, context } = user
    const capture = async screen => {
      for (const proofWidth of [1440, 390]) {
        await page.setViewportSize({ width: proofWidth, height: 900 })
        await page.screenshot({ path: evidence + '/' + screen + '-' + proofWidth + '.png', fullPage: true })
      }
      await page.setViewportSize({ width, height: 900 })
    }
    try {
      const run = (op, body) => api(context, origin, op, body)
      const job = await run('vacancy', { title: 'Reference call supervisor ' + width, manager: ownerEmail, headcount: 1, location: 'Denver, CO', compensation: { currency: 'USD', min: 7000000, max: 9000000, period: 'year' } })
      await run('rubric', { id: job.id, criteria: [{ name: 'Safety', description: 'Explains safe work' }] })
      await run('interview-plan', { id: job.id, plan: [{ name: 'Work review', stageName: 'Interview' }] })
      const approval = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
      await run('decide-approval', { id: approval.id, decision: 'approved', version: approval.version, reason: 'Approved headcount' })
      const published = await run('publish', { id: job.id })
      const { application: app } = await run('candidate', { name: 'Synthetic Lodge Reference ' + width, email: 'synthetic-lodge-ref-' + width + '@example.test', source: 'Direct', consentBasis: 'manual', vacancy: job.id })
      await page.goto(origin + '/app?application=' + app.id)
      await page.getByRole('tab', { name: 'Decisions', exact: true }).click()
      let panel = page.getByRole('region', { name: 'Phone references', exact: true })
      assert.equal(await panel.getByLabel('Reference questions, one per line', { exact: true }).count(), 0)
      await panel.getByRole('link', { name: 'Reference settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Reference settings', exact: true })
      await settings.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
      await settings.getByLabel('Reference questions, one per line', { exact: true }).fill('Describe their work on the crew')
      await settings.getByLabel('Allow interviewer readers', { exact: true }).check()
      await settings.getByRole('button', { name: 'Save reference questionnaire', exact: true }).click()
      await settings.getByText('Questionnaire version 1', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'reference settings fit')
      await iconTooltips(page)
      await capture('reference-settings')
      await settings.getByRole('link', { name: 'Back to application', exact: true }).click()
      await page.getByRole('tab', { name: 'Decisions', exact: true }).click()
      panel = page.getByRole('region', { name: 'Phone references', exact: true })
      assert.equal(await panel.getByRole('button', { name: 'Save reference questionnaire', exact: true }).count(), 0)
      await panel.getByText('New call task', { exact: true }).click()
      await panel.getByLabel('Call task note', { exact: true }).fill('Call former supervisor')
      await panel.getByLabel('Call due date', { exact: true }).fill('2026-12-03')
      await panel.getByLabel('Assigned caller').selectOption(ownerEmail)
      await panel.getByRole('button', { name: 'Create call-references task', exact: true }).click()
      await panel.getByText('Record call answers', { exact: true }).click()
      await panel.getByLabel('Referee name', { exact: true }).fill('Synthetic Lodge Referee')
      await panel.getByLabel('Referee relationship', { exact: true }).fill('Former supervisor')
      await panel.getByLabel('Call source evidence', { exact: true }).fill('Employer-provided phone number; call made by the assigned caller')
      await panel.getByLabel('Recorded consent evidence', { exact: true }).fill('Referee verbally agreed to record this work reference')
      await panel.getByLabel("I recorded the referee's consent to this reference", { exact: true }).check()
      await panel.getByLabel('Describe their work on the crew', { exact: true }).fill('Led the safety briefing every shift')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'reference form fits')
      await iconTooltips(page)
      await capture('reference-recording')
      await panel.getByRole('button', { name: 'Save manually recorded answers', exact: true }).click()
      await panel.getByText('Manually recorded · answer version 1', { exact: true }).waitFor()
      await panel.getByText('Led the safety briefing every shift', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'reference history fits')
      await iconTooltips(page)
      await capture('reference-history')
      assert.equal((await current(context, origin)).applications.find(a => a.id === app.id).stage, app.stage)
      const email = 'interviewer@dev.localhost'
      await run('member', { email, name: 'Ivy Chen', roles: ['interviewer'] })
      const level = await run('permission-level', { name: 'Reference reader ' + app.id, permissions: ['contact', 'export'] })
      await run('hiring-team', { id: job.id, interviewers: [email] })
      await run('job-levels', { id: job.id, roles: { interviewers: level.id } })
      await run('assign-reviewers', { application: app.id, reviewers: [email] })
      await run('task', { application: app.id, kind: 'task', purpose: 'call-references', note: 'Assigned reader call', due: '2026-12-03', owner: email })
      const reader = await session(browser, root, origin, 'interviewer', width)
      try {
        await reader.page.goto(origin + '/app?application=' + app.id)
        await reader.page.getByRole('tab', { name: 'References', exact: true }).click()
        const references = reader.page.getByRole('region', { name: 'Phone references', exact: true })
        await references.getByText('Led the safety briefing every shift', { exact: true }).waitFor()
        assert.equal(await references.getByText('Record call answers', { exact: true }).count(), 0, 'assignment and read permission do not grant recording authority')
        assert.equal(await references.getByRole('link', { name: 'Reference settings', exact: true }).count(), 0, 'reader cannot configure the questionnaire')
        for (const proofWidth of [1440, 390]) {
          await reader.page.setViewportSize({ width: proofWidth, height: 900 })
          await reader.page.screenshot({ path: evidence + '/reference-reader-' + proofWidth + '.png', fullPage: true })
        }
        await reader.page.setViewportSize({ width, height: 900 })
        await run('job-levels', { id: job.id, roles: { interviewers: 'lodge-interviewer' } })
        await reader.page.goto(origin + '/app?application=' + app.id)
        await reader.page.getByRole('tab', { name: 'Overview', exact: true }).waitFor()
        assert.equal(await reader.page.getByRole('tab', { name: 'References', exact: true }).count(), 0, 'revoking contact permission removes reference access')
      } finally {
        await reader.context.close()
        await run('assign-reviewers', { application: app.id, reviewers: [] })
        await run('hiring-team', { id: job.id, interviewers: [] })
      }
      await onlineReferencePage(browser, { root, origin, width, user, job: published, run })
      await capture('reference-online-response')
    } catch (error) {
      await page.screenshot({ path: evidence + '/reference-error-' + width + '.png', fullPage: true, mask: [page.getByLabel(/^Private link for /)] })
      console.error('Reference screen failed at width ' + width + ': ' + await page.title())
      throw error
    } finally { await context.close() }
  }
}

async function onlineReferencePage(browser, { root, origin, width, user, job, run }) {
  const candidate = await session(browser, root, origin, 'manager', width)
  const referee = await browser.newPage({ viewport: { width: 390, height: 900 } })
  try {
    const email = (await current(candidate.context, origin)).actor.email
    const applied = await candidate.context.request.post(origin + '/jobs/' + job.slug, { headers: { origin }, form: {
      name: 'Synthetic online reference finalist', email, noticeVersion: '1', consent: 'yes',
    } })
    assert.equal(applied.status(), 200)
    const receiptId = (await applied.text()).match(/LDG-[A-F0-9]{8}/)[0]
    const receipt = (await current(user.context, origin)).receipts.find(r => r.id === receiptId)
    const application = receipt.application, stage = job.stages.at(-1).id
    await run('move', { application, to: stage, reason: 'Finalist selected for references' })
    const before = (await current(user.context, origin)).applications.find(a => a.id === application)
    const question = 'Describe their work on the crew'
    await run('reference-questionnaire', { application, version: 0, questions: [question], roles: ['owner'] })
    const { page } = user
    await page.goto(origin + '/app?application=' + application)
    await page.getByRole('tab', { name: 'Decisions', exact: true }).click()
    const online = page.getByRole('region', { name: 'Online references', exact: true })
    await online.getByRole('button', { name: 'Request references', exact: true }).click()
    await online.getByText('Waiting for the candidate to nominate referees.', { exact: true }).waitFor()
    const account = origin + '/candidate/receipts/' + receiptId + '/account'
    await candidate.page.goto(account)
    await candidate.page.getByRole('heading', { name: 'References requested', exact: true }).waitFor()
    const refereeName = 'Synthetic Online Referee'
    await candidate.page.getByLabel('Referee name', { exact: true }).fill(refereeName)
    await candidate.page.getByLabel('Referee email', { exact: true }).fill('synthetic-online-referee@example.test')
    await candidate.page.getByLabel('Professional relationship', { exact: true }).fill('Former supervisor')
    await candidate.page.getByLabel('This referee agreed to be contacted about my application.', { exact: true }).check()
    await candidate.page.getByRole('button', { name: 'Nominate referee', exact: true }).click()
    await candidate.page.getByText(refereeName + ' · Former supervisor', { exact: true }).waitFor()
    await page.goto(origin + '/app?application=' + application)
    await page.getByRole('tab', { name: 'Decisions', exact: true }).click()
    await online.getByRole('button', { name: 'Create private link', exact: true }).click()
    const link = await online.getByLabel('Private link for ' + refereeName, { exact: true }).inputValue()
    const answer = 'Led work planning for the whole crew'
    try {
      const opened = await referee.goto(link)
      assert.equal(opened.status(), 200)
      await referee.getByLabel(question, { exact: true }).fill(answer)
      await referee.getByLabel('I am the named referee and agree to share these answers with the hiring team.', { exact: true }).check()
      await referee.getByRole('button', { name: 'Submit reference', exact: true }).click()
      await referee.getByRole('heading', { name: 'Reference received', exact: true }).waitFor()
      assert.ok(await referee.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the referee form fits a phone')
    } catch {
      throw new Error('The private referee browser journey did not complete')
    }
    await page.goto(origin + '/app?application=' + application)
    await page.getByRole('tab', { name: 'Decisions', exact: true }).click()
    await online.getByText(refereeName + ' · Online response', { exact: true }).click()
    await online.getByText(answer, { exact: true }).waitFor()
    const after = (await current(user.context, origin)).applications.find(a => a.id === application)
    assert.deepEqual([after.stage, after.history], [before.stage, before.history])
  } finally { await referee.close(); await candidate.context.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import('@playwright/test')
  const { start } = await import('./browser-runtime.mjs')
  const root = process.cwd(), server = await start(root, 8787)
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] })
  try {
    const owner = await session(browser, root, server.origin, 'owner', 1440)
    let email
    try {
      const w = await current(owner.context, server.origin)
      email = w.actor.email
      if (!w.business) {
        const { BUSINESS } = await import('./harness.mjs')
        await api(owner.context, server.origin, 'business', BUSINESS)
      }
      if (!w.members?.some(member => member.email === 'manager@dev.localhost')) {
        await api(owner.context, server.origin, 'member', { email: 'manager@dev.localhost', name: 'Morgan Lee', roles: ['manager'] })
      }
    } finally { await owner.context.close() }
    await referencePage(browser, { root, origin: server.origin, evidence: process.env.LODGE_EVIDENCE, ownerEmail: email })
    console.log('HIRE-008 phone and online reference journeys passed; screen proof captured at 1440 and 390')
  } finally { await browser.close(); await server.close() }
}
