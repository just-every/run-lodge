import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { current, session } from './browser-journey.mjs'
import { browserWidths } from './browser-widths.mjs'
import { resumeFiles, unreadableResume } from './resume-fixtures.mjs'

/** DATA-002: resumes submitted on the public jobs page and read from the hiring queue. */
export async function applicationResumePage(browser, { root, origin, run, evidence, ownerEmail }) {
 for (const width of browserWidths) {
  const title = 'Warehouse resume review ' + width
  const v = await run('vacancy', { title, headcount: 1, location: 'Brooklyn, NY', manager: 'manager@dev.localhost', compensation: { currency: 'USD', min: 5000000, max: 7000000, period: 'year' } })
  await run('rubric', { id: v.id, criteria: [{ name: 'Inventory', description: 'Inventory experience' }] })
  await run('interview-plan', { id: v.id, plan: [{ name: 'Interview', stageName: 'Interview' }] })
  const request = await run('request-vacancy-approval', { id: v.id, approver: ownerEmail })
  await run('decide-approval', { id: request.id, version: request.version, decision: 'approved', reason: 'Budgeted opening' })
  const job = await run('publish', { id: v.id })
  const jobUrl = origin + '/app?job=' + job.id
  await run('hiring-team', { id: job.id, recruiters: ['manager@dev.localhost'] })
  await run('blind-review', { id: job.id, enabled: true, stages: [job.stages[0].id], revealStage: job.stages[2].id })

  const phone = '+1 (212) 555-0147', location = '55 Pine Street'
  const submissions = ['Robin Carter', 'Taylor Rowan', 'Jamie Morris', 'Avery Brooks'].map((name, i) => {
   const email = `queue-${width}-${i}@example.test`
   const file = i < 3 ? resumeFiles(name, email, `applicant-${i}`, phone)[[2, 0, 1][i]] : unreadableResume
   return { name, email, file }
  })
  const applicant = await browser.newContext({ viewport: { width, height: 1000 } })
  try {
   const form = await applicant.newPage()
   for (const { name, email, file } of submissions) {
    await form.goto(origin + '/jobs')
    await form.getByRole('link', { name: title, exact: true }).click()
    await form.getByLabel('Full name').fill(name)
    await form.getByLabel('Email').fill(email)
    await form.getByLabel('Phone (optional)').fill(phone)
    await form.getByLabel('Where you are based (optional)').fill(location)
    await form.getByLabel(/^Resume \(/).setInputFiles({ name: file.name, mimeType: file.mediaType, buffer: file.bytes })
    await form.getByLabel('I have read privacy notice', { exact: false }).check()
    await form.getByRole('button', { name: 'Submit application' }).click()
    await form.getByRole('heading', { name: 'Application received' }).waitFor()
   }
  } finally { await applicant.close() }

  const staff = await session(browser, root, origin, 'manager', width)
  try {
   const { page, context } = staff
   const w = await current(context, origin)
   const robin = w.applications.find(a => a.vacancy === job.id && a.candidateName === submissions[0].name)
   const original = w.documents.find(d => d.application === robin.id && d.kind === 'resume')
   await run('blind-identity', { application: robin.id, schools: ['North College'], years: ['2020'] })
   await run('assign-reviewers', { application: robin.id, reviewers: ['interviewer@dev.localhost'] })
   const reviewer = await session(browser, root, origin, 'interviewer', width)
   try {
    const originalRequests = []
    reviewer.page.on('request', request => {
     if (request.url().includes('/document/' + original.id)) originalRequests.push(request.url())
    })
    await reviewer.page.goto(jobUrl)
    const queue = reviewer.page.getByRole('region', { name: 'Review queue', exact: true })
    await expect(queue.getByRole('button', { name: /^Application / })).toBeVisible()
    const resume = queue.getByRole('region', { name: 'Blind review resume' })
    await expect(resume).toContainText('Inventory planning, forklift inspections')
    for (const value of [submissions[0].name, submissions[0].email, phone, location, 'North College', original.name]) {
     await expect(queue).not.toContainText(value)
    }
    await expect(resume).not.toContainText('2020')
    await expect(queue.getByRole('region', { name: /^Resume facts:/ })).toHaveCount(0)
    await expect(queue.locator('a[href*="/download/document/"]')).toHaveCount(0)
    assert.deepEqual(originalRequests, [])
    for (const action of ['view', 'download']) {
     assert.equal((await reviewer.context.request.get(origin + `/api/lodge/${action}/document/` + original.id)).status(), 404)
    }
   } finally { await reviewer.context.close() }

   await page.goto(jobUrl)
   const queue = page.getByRole('region', { name: 'Review queue', exact: true })
   const visibleFacts = queue.getByRole('region', { name: 'Resume facts: ' + original.name, exact: true })
   await expect(visibleFacts.locator('blockquote')).toHaveCount(3)
   // The manager can keep reviewing the application after losing the recruiter's full view.
   await run('hiring-team', { id: job.id, recruiters: [] })
   await expect(visibleFacts.locator('blockquote')).toHaveCount(0)
   for (const action of ['view', 'download']) {
    assert.equal((await context.request.get(origin + `/api/lodge/${action}/document/` + original.id)).status(), 404)
   }
   await page.goto(jobUrl)
   await expect(queue.getByRole('region', { name: 'Blind review resume' })).toBeVisible()
   await expect(queue.getByRole('region', { name: /^Resume facts:/ })).toHaveCount(0)
   await run('hiring-team', { id: job.id, recruiters: ['manager@dev.localhost'] })
   await page.goto(jobUrl)
   for (const { name, file } of submissions) {
    await expect(queue.getByRole('button', { name, exact: true })).toBeVisible()
    const facts = queue.getByRole('region', { name: 'Resume facts: ' + file.name, exact: true })
    if (file === unreadableResume) {
     await expect(facts.getByRole('status')).toContainText('Could not extract resume facts from ' + file.name)
     await expect(facts.locator('blockquote')).toHaveCount(0)
    } else {
     await expect(facts.locator('dt')).toHaveText(['Employment', 'Education', 'Skills'])
     await expect(facts.locator('blockquote')).toHaveText([
      'Warehouse lead at Cedar Supply, 2021-2026',
      'Associate degree in logistics, North College, 2020',
      'Inventory planning, forklift inspections',
     ])
     await expect(facts).not.toContainText('Gender: woman')
    }
    const [download] = await Promise.all([
     page.waitForEvent('download'),
     queue.getByRole('link', { name: file.name, exact: true }).click(),
    ])
    assert.equal(download.suggestedFilename(), file.name)
    assert.deepEqual(await readFile(await download.path()), file.bytes)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'resume review fits viewport')
    await page.screenshot({ path: join(evidence, `DATA-002-queue-${file.name}-${width}.png`), fullPage: true })
    if (file !== unreadableResume) await queue.getByRole('button', { name: 'Skip for now', exact: true }).click()
   }
  } finally { await staff.context.close() }
 }
}
