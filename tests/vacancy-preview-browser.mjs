import assert from 'node:assert/strict'
import { join } from 'node:path'
import { current, session } from './browser-journey.mjs'
import { browserWidths } from './browser-widths.mjs'
import { brandInput, employerLogo } from './careers-driver.mjs'

export async function vacancyPreviewPage(browser, { root, origin, run, evidence, ownerEmail }) {
  const title = 'Site planning coordinator', question = 'Which planning tool do you use?'
  const job = await run('vacancy', {
    title: 'Replacement for planning lead', department: 'Private projects', location: 'Queens, NY',
    manager: 'manager@dev.localhost', headcount: 1, description: 'Coordinate the weekly site plan.',
    compensation: { currency: 'USD', min: 7000000, max: 8500000, period: 'year' },
  })
  await run('vacancy-privacy', { id: job.id, confidential: true, publicTitle: title })
  await run('careers-brand', { ...brandInput, logo: await employerLogo() })
  const library = await run('question', { text: question, type: 'short-text', required: false })
  await run('job-questions', { id: job.id, questions: [{ question: library.id, required: true }] })

  async function checkCandidatePage(page) {
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    await page.getByText(job.description, { exact: true }).waitFor()
    await page.getByText('Pay for Queens, NY: $70,000–$85,000 a year', { exact: true }).waitFor()
    await page.getByText(brandInput.intro, { exact: true }).waitFor()
    const logo = page.getByRole('img', { name: /logo$/ })
    await logo.evaluate(img => img.decode())
    const employer = await page.locator('.employer-brand').boundingBox(), lodge = await page.locator('.rer-brand').boundingBox()
    assert.ok(lodge && employer && lodge.y + lodge.height <= employer.y, 'the Lodge wordmark fits above the employer header')
    assert.equal(await page.getByRole('button', { name: 'Submit application' }).evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(25, 75, 59)')
    assert.ok(await page.getByLabel(question, { exact: true }).evaluate(field => field.required))
    const visible = await page.locator('main').innerText()
    assert.ok(!visible.includes(job.title) && !visible.includes(job.department))
  }

  let previewUrl
  for (const width of browserWidths) {
    const manager = await session(browser, root, origin, 'manager', width)
    try {
      await manager.page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Vacancies' }).click()
      await manager.page.getByRole('button', { name: 'Open ' + job.title }).click()
      const [preview] = await Promise.all([
        manager.page.waitForEvent('popup'),
        manager.page.getByRole('link', { name: /Preview application page/ }).click(),
      ])
      await preview.getByText('Draft preview', { exact: true }).waitFor()
      await checkCandidatePage(preview)
      assert.ok(await preview.getByRole('button', { name: 'Submit application' }).isDisabled())
      assert.equal(await preview.locator('[data-careers-draft]').count(), 0)
      assert.ok(await preview.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await preview.screenshot({ path: join(evidence, `vacancy-preview-${width}.png`), fullPage: true })
      previewUrl = preview.url()
      assert.equal((await manager.context.request.post(previewUrl, { headers: { origin } })).status(), 404)
    } finally { await manager.context.close() }
  }

  const interviewer = await session(browser, root, origin, 'interviewer', 1440)
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    assert.equal((await page.goto(previewUrl)).status(), 401)
    assert.equal((await interviewer.page.goto(previewUrl)).status(), 404)
    await page.goto(origin + '/jobs')
    assert.equal(await page.getByRole('link', { name: title }).count(), 0)

    await run('rubric', { id: job.id, criteria: [{ name: 'Planning', description: 'Builds a workable site plan.' }] })
    await run('interview-plan', { id: job.id, plan: [{ name: 'Planning discussion', stageName: 'Interview' }] })
    const asked = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
    await run('decide-approval', { id: asked.id, version: asked.version, decision: 'approved', reason: 'Budget approved' })
    // The first publication issues the public slug. Withdraw it to test a real, known application URL while in draft.
    const published = await run('publish', { id: job.id })
    const publicUrl = origin + '/jobs/' + published.slug
    await run('unpublish', { id: job.id, reason: 'Check the draft before reopening' })
    assert.equal((await page.goto(publicUrl)).status(), 404)
    const applicant = { name: 'Sam Rivera', email: 'sam-preview@example.test', noticeVersion: String(published.noticeVersion), consent: 'yes', ['q-' + library.id]: 'A weekly schedule' }
    assert.equal((await visitor.request.post(publicUrl, { headers: { origin }, form: applicant })).status(), 404)

    await run('publish', { id: job.id })
    await page.goto(publicUrl)
    await checkCandidatePage(page)
    await page.getByLabel('Full name', { exact: true }).fill(applicant.name)
    await page.getByLabel('Email', { exact: true }).fill(applicant.email)
    await page.getByLabel(question).fill(applicant['q-' + library.id])
    await page.getByLabel('I have read privacy notice', { exact: false }).check()
    await page.getByRole('button', { name: 'Submit application' }).click()
    await page.getByRole('heading', { name: 'Application received' }).waitFor()
    const manager = await session(browser, root, origin, 'manager', 1440)
    try {
      assert.equal((await manager.context.request.get(previewUrl)).status(), 404)
      assert.equal((await current(manager.context, origin)).applications.filter(a => a.vacancy === job.id).length, 1)
    } finally { await manager.context.close() }
    await run('close-vacancy', { id: job.id, reason: 'Preview journey complete' })
  } finally { await visitor.close(); await interviewer.context.close() }
}
