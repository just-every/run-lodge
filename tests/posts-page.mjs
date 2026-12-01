import { browserWidths } from './browser-widths.mjs'
// ATTR-012 in a browser: the people who run a job add a post with its own title
// and one of the job's approved offices, put it live, and the careers page lists
// the post in place of the job. ATTR-002 adds a clipboard link to that post.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { current, session } from './browser-journey.mjs'

/** A job approved for two offices; at each width a new post goes live through the app and opens from /jobs. Returns the job. */
export async function postsPage(browser, { root, origin, run, offices, evidence }) {
  const job = await run('vacancy', { title: 'Yard hand', officeId: offices[0].id, locations: [offices[1].id], payRanges: offices.map(o => ({ officeId: o.id, compensation: { currency: 'USD', min: 4200000, max: 4800000, period: 'year' } })), headcount: 2, manager: 'manager@dev.localhost', compensation: { currency: 'USD', min: 4200000, max: 4800000, period: 'year' }, description: 'Load and stack.' })
  await run('rubric', { id: job.id, criteria: [{ name: 'Safety', description: 'Works safely around loaders' }] })
  await run('interview-plan', { id: job.id, plan: [{ name: 'Walk', stageName: 'Interview', durationMinutes: 30 }] })
  const asked = await run('request-vacancy-approval', { id: job.id, approver: 'approver@dev.localhost' })
  const approver = await session(browser, root, origin, 'approver', 1440)
  const version = (await current(approver.context, origin)).approvals.find(x => x.id === asked.id).currentVersion
  await run('decide-approval', { id: asked.id, decision: 'approved', reason: 'Budgeted', version }, approver.context)
  await approver.context.close()
  await run('publish', { id: job.id })
  for (const width of browserWidths) {
    const title = `Yard hand — ${offices[1].name} ${width}`
    const campaign = `Summer crew ${width}`
    const owner = await session(browser, root, origin, 'owner', width)
    let shareUrl
    try {
      const page = owner.page
      await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Vacancies', exact: true }).click()
      await page.getByRole('button', { name: 'Open Yard hand' }).click()
      const posts = page.getByRole('region', { name: 'Job posts' })
      await posts.getByText('Add a post', { exact: true }).click()
      const add = posts.locator('details', { has: page.getByText('Add a post', { exact: true }) })
      await add.getByLabel('Post title').fill(title)
      await add.getByLabel(offices[1].name, { exact: true }).check()
      await add.getByRole('button', { name: 'Add post' }).click()
      await posts.getByText(`Change post “${title}”`).click()
      const edit = posts.locator('details', { has: page.getByText(`Change post “${title}”`) })
      await edit.getByRole('button', { name: 'Go live' }).click()
      await posts.locator('tr', { hasText: title }).getByText('live', { exact: true }).waitFor()
      const links = edit.getByRole('region', { name: 'Tracked application links' })
      await links.getByLabel('Job board').selectOption('ZipRecruiter')
      await links.getByLabel('Campaign name').fill(campaign)
      await links.getByRole('button', { name: 'Create tracked link' }).click()
      const url = links.getByLabel(`Application link for ZipRecruiter, ${campaign}`)
      await owner.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
      await links.getByRole('button', { name: 'Copy link' }).click()
      await links.getByRole('status').filter({ hasText: 'Copied the ZipRecruiter link' }).waitFor()
      shareUrl = await page.evaluate(() => navigator.clipboard.readText())
      assert.equal(shareUrl, await url.inputValue())
      const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
      assert.ok(scroll <= inner + 1, `job posts at ${width}: no sideways scrolling (${scroll} > ${inner})`)
      await page.screenshot({ path: join(evidence, `job-posts-${width}.png`), fullPage: true })
    } finally { await owner.context.close() }
    const visitor = await browser.newContext({ viewport: { width, height: 1000 } })
    try {
      const page = await visitor.newPage()
      await page.goto(origin + '/jobs')
      assert.equal(await page.getByRole('link', { name: 'Yard hand', exact: true }).count(), 0, 'the job’s own page gives way to its live posts')
      await page.getByRole('link', { name: title, exact: true }).click()
      await page.getByRole('heading', { name: title }).waitFor()
      assert.ok((await page.textContent('main')).includes(offices[1].name), 'the post shows its own office')
      await page.screenshot({ path: join(evidence, `job-post-page-${width}.png`), fullPage: true })
      await page.goto(shareUrl)
      await page.getByRole('heading', { name: title }).waitFor()
      assert.equal(await page.locator('form').getAttribute('action'), shareUrl.slice(origin.length))
      await page.getByLabel('Full name').fill(`Tracked applicant ${width}`)
      await page.getByLabel('Email', { exact: true }).fill(`tracked-${width}@example.test`)
      await page.getByLabel('I have read privacy notice version', { exact: false }).check()
      await page.getByRole('button', { name: 'Submit application' }).click()
      await page.getByText(/LDG-[0-9A-F]{8}/).waitFor()
    } finally { await visitor.close() }
  }
  return job
}
