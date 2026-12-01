import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { chromium, expect, request } from '@playwright/test'
import { readDevKey, signInAs } from '../src/modules/operator-auth/dev/sign-in-as.mjs'
import { api, current } from './browser-journey.mjs'
import { freePort, start } from './browser-runtime.mjs'
import { BUSINESS } from './harness.mjs'
import { RANGE, RUBRIC } from './hiring-fixture.mjs'

// A native X11 shortcut activates the real unpacked extension and grants activeTab.
function captureAction() {
  const xdotool = process.env.LODGE_XDOTOOL ?? 'xdotool'
  const windows = execFileSync(xdotool, ['search', '--onlyvisible', '--class', 'chromium|chrome|edge'], { encoding: 'utf8' }).trim().split('\n')
  execFileSync(xdotool, ['windowfocus', windows.at(-1), 'key', '--clearmodifiers', 'alt+shift+j'])
}

async function journey(root, origin, pageUrl, browser) {
  const key = await readDevKey(root)
  const ownerLogin = await signInAs({ origin, key })
  const owner = { request: await request.newContext({ extraHTTPHeaders: { cookie: ownerLogin.header } }) }
  const cmd = (op, input) => api(owner, origin, op, input)
  const email = 'interviewer@dev.localhost'
  const name = 'Local Profile ' + crypto.randomUUID().slice(0, 8)
  try {
    const initial = await current(owner, origin)
    if (!initial.business) await cmd('business', BUSINESS)
    await cmd('member', { email, name: 'Browser sourcer', roles: ['interviewer'] })
    const job = await cmd('vacancy', { title: name + ' role', location: 'Denver, CO', compensation: RANGE, headcount: 1, manager: initial.actor.email })
    const rubric = await cmd('rubric', { id: job.id, criteria: RUBRIC })
    await cmd('interview-plan', { id: job.id, plan: [{ name: 'Interview', stage: rubric.stages[2].id }] })
    const approval = await cmd('request-vacancy-approval', { id: job.id, approver: initial.actor.email })
    await cmd('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Test approval' })
    await cmd('publish', { id: job.id })
    await cmd('hiring-team', { id: job.id, sourcers: [email] })

    const login = await signInAs({ origin, key, as: 'interviewer' })
    await browser.addCookies(login.cookies.map(cookie => ({ ...cookie, url: origin })))
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker')
    const options = await browser.newPage()
    await options.goto(new URL('options.html', worker.url()).href)
    await options.getByLabel('Lodge workspace URL').fill(origin)
    await options.getByRole('button', { name: 'Save workspace' }).click()
    await expect(options.getByRole('status')).toHaveText('Workspace saved.')
    await options.close()

    const profile = await browser.newPage()
    async function capture(url, person) {
      await profile.goto(url)
      await profile.bringToFront()
      await profile.locator('#selection').evaluate(node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
      })
      const [page] = await Promise.all([browser.waitForEvent('page', { timeout: 10000 }), Promise.resolve().then(captureAction)])
      const review = page.getByRole('region', { name: 'Review browser capture' })
      await review.waitFor({ timeout: 60000 })
      assert.equal(new URL(page.url()).hash, '', 'the draft is removed from the address after handoff')
      await expect(review.getByLabel('Page URL', { exact: true })).toHaveValue(url)
      await expect(review.getByLabel('Selected text')).toHaveValue('Field operations · 8 years')
      await review.getByLabel('Selected text').fill('Field operations')
      await review.getByLabel('Name', { exact: true }).fill(person)
      await review.locator('select[name="vacancy"]').selectOption(job.id)
      await review.getByLabel('Basis for keeping their details').fill('Prospect asked to be considered')
      await review.getByRole('button', { name: 'Check for matches' }).click()
      return page
    }

    const page = await capture(pageUrl, name)
    await page.getByText('No matches found', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add prospect to job' }).click()
    await page.getByText('Prospect added to ' + job.title + '.', { exact: true }).waitFor()
    await page.close()
    const duplicate = await capture(pageUrl, name)
    await duplicate.getByText('Already on this job', { exact: false }).waitFor()
    await expect(duplicate.getByText(name, { exact: true })).toBeVisible()
    await expect(duplicate.getByRole('button', { name: 'Add prospect to job' })).toHaveCount(0)
    await duplicate.close()

    const pending = await capture(pageUrl + '/second', name + ' second')
    await pending.getByText('No matches found', { exact: true }).waitFor()
    await cmd('member', { email, name: 'Browser sourcer', roles: ['interviewer'], active: false })
    await pending.getByRole('button', { name: 'Add prospect to job' }).click()
    await expect(pending.getByRole('alert')).toHaveText(/Active Lodge membership required|Sign in required/)
    const saved = (await current(owner, origin)).applications.filter(app => app.vacancy === job.id)
    assert.equal(saved.length, 1)
    assert.equal(saved[0].source, 'Sourced: extension')
    assert.deepEqual([saved[0].credit.kind, saved[0].credit.who], ['sourcer', email])
    assert.deepEqual(saved[0].prospectCapture, { pageUrl, selectedText: 'Field operations', consentNote: 'Prospect asked to be considered' })
  } finally {
    await owner.request.dispose()
  }
}

const root = resolve(process.env.LODGE_BROWSER_ROOT ?? process.cwd())
await mkdir(join(root, '.cache'), { recursive: true })
const profileDir = await mkdtemp(join(root, '.cache/prospect-browser-'))
const profileServer = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end('<!doctype html><html lang="en"><title>Test profile</title><p id="selection">Field operations · 8 years<span hidden>hidden profile data</span></p><p>Unselected profile details</p>')
})
profileServer.listen(0, '127.0.0.1')
await once(profileServer, 'listening')
let lodge, browser
try {
  const runningOrigin = process.env.LODGE_BROWSER_ORIGIN
  if (!runningOrigin) lodge = await start(root, await freePort())
  const extension = join(root, 'extensions/lodge-prospect')
  browser = await chromium.launchPersistentContext(profileDir, {
    headless: false, executablePath: process.env.LODGE_CHROMIUM_EXECUTABLE, channel: 'chromium',
    args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  await journey(root, runningOrigin ?? lodge.origin, 'http://127.0.0.1:' + profileServer.address().port + '/profile', browser)
  console.log('CRM-007 browser capture, duplicate review, sourcer credit and membership revocation passed')
} finally {
  await browser?.close()
  await lodge?.close()
  await new Promise(ok => profileServer.close(ok))
  await rm(profileDir, { recursive: true, force: true })
}
