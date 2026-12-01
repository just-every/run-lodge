import {queuedEntrypoint} from '@runeditrun/rer/queued-entry';
const queued=await queuedEntrypoint(import.meta.url,'verify:runtime');if(queued!==null)process.exit(queued);
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { chromium } from '@playwright/test'

const socket = createServer()
await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
// The installed homepage reads the claim state from D1: run the emitted Worker
// on its own migrated store, never the checkout's local data.
const persist = await mkdtemp(join(tmpdir(), 'lodge-runtime-'))
const origin = `http://127.0.0.1:${port}`
const wrangler = ['node_modules/wrangler/bin/wrangler.js']
const config = 'dist/server/wrangler.json'
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' }
let worker, branded

async function start(cwd, vars = {}) {
  worker = spawn(process.execPath, [...wrangler, 'dev', '--inspector-port', '0', '--local', '--persist-to', persist,
    '--ip', '127.0.0.1', '--config', config, '--port', String(port),
    ...Object.entries(vars).flatMap(([key, value]) => ['--var', `${key}:${value}`])], {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  worker.stdout.on('data', chunk => { output += chunk })
  worker.stderr.on('data', chunk => { output += chunk })
  let ready = false
  for (let attempt = 0; attempt < 120; attempt++) {
    if (worker.exitCode !== null) throw new Error(output)
    try { ready = (await fetch(`${origin}/health`)).ok } catch {}
    if (ready) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.ok(ready, output)
}

async function stop() {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    worker.kill('SIGTERM')
    await new Promise(resolve => worker.exitCode !== null ? resolve() : worker.once('exit', resolve))
  }
}

async function brandedCheckout(name) {
  const root = process.cwd(), checkout = await mkdtemp(join(tmpdir(), 'lodge-branding-'))
  try {
    await cp(root, checkout, { recursive: true, filter: source => {
      const top = relative(root, source).split(sep)[0]
      return !top.startsWith('.') && !['dist', 'node_modules', 'exports', 'delivery-artifact', 'rer-package'].includes(top)
    } })
    await symlink(join(root, 'node_modules'), join(checkout, 'node_modules'), 'dir')
    const path = join(checkout, 'src/branding.json')
    const current = JSON.parse(await readFile(path, 'utf8'))
    await writeFile(path, JSON.stringify({ ...current, name }))
    execFileSync(process.execPath, [join(checkout, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], {
      cwd: checkout, env,
    })
    return checkout
  } catch (error) {
    await rm(checkout, { recursive: true, force: true })
    throw error
  }
}

try {
  execFileSync(process.execPath, [...wrangler, 'd1', 'migrations', 'apply', 'lodge', '--local', '--persist-to', persist, '--config', config], { stdio: 'pipe', env: { ...env, CI: '1' } })
  await start(process.cwd())
  const health = await (await fetch(`${origin}/health`)).json()
  assert.equal(health.status, 'ok')
  assert.equal(health.ok, true)
  assert.deepEqual(Object.keys(health.deployment ?? {}).sort(), ['fingerprint', 'sourceSha', 'versionId'])
  const document = await fetch(origin)
  assert.equal(document.status, 200)
  const branding = JSON.parse(await readFile(new URL('../src/branding.json', import.meta.url)))
  assert.ok((await document.text()).includes(branding.name))
  for (const path of ['/missing', '/health/extra', '/api', '/api/missing']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path)
  }
  console.log('HTTP-001 passed against emitted local Worker: health, the installed homepage, HTTP and document 404s')

  // Branded build proves the signed-in shell uses the setup company name, not the seed name.
  await stop()
  const name = 'Ashgrove Talent Partners'
  const token = 'synthetic-branding-bootstrap-token-0123456789'
  branded = await brandedCheckout(name)
  await start(branded, {
    AUTH_ORIGIN: origin, AUTH_LOCAL: 'true', OWNER_EMAIL: 'owner@example.test',
    SESSION_SECRET: 'synthetic-branding-session-secret-0123456789',
    INSTALLATION_KEY: 'synthetic-branding-installation-key-0123456789',
    SETUP_TOKEN: token, MAIL_PROVIDER: 'none',
  })
  const signInHtml = await (await fetch(`${origin}/signin`)).text()
  assert.ok(signInHtml.includes(`<span data-rer-name>${name}</span>`))
  const bootstrap = await fetch(`${origin}/auth/bootstrap`, {
    method: 'POST', redirect: 'manual',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, displayName: 'Ashgrove Owner' }),
  })
  assert.equal(bootstrap.status, 303)
  const cookie = (bootstrap.headers.get('set-cookie') ?? '').split(';')[0]
  assert.ok(cookie)
  const setup = await fetch(`${origin}/setup`, {
    method: 'POST', redirect: 'manual',
    headers: { origin, cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ confirm: 'yes' }),
  })
  assert.equal(setup.status, 303)
  const agents = await fetch(`${origin}/agents`, { headers: { cookie }, redirect: 'manual' })
  assert.equal(agents.status, 200)
  const agentsHtml = await agents.text()
  assert.ok(agentsHtml.includes(`<a href="/app">${name}</a>`))
  assert.equal(agentsHtml.includes('>Lodge<'), false)

  const browser = await chromium.launch({ headless: true, ...(process.env.LODGE_CHROMIUM ? { executablePath: process.env.LODGE_CHROMIUM } : {}), args: ['--use-mock-keychain', '--password-store=basic'] })
  try {
    const [cookieName, ...cookieVal] = cookie.split('=')
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.addCookies([{ name: cookieName, value: cookieVal.join('='), url: origin }])
    const page = await context.newPage()
    await page.goto(`${origin}/app`, { waitUntil: 'networkidle' })
    await page.waitForSelector('.lockup [data-rer-name]')
    const lockup = (await page.locator('.lockup [data-rer-name]').innerText()).trim()
    const title = await page.title()
    const foot = (await page.locator('.shell-foot').innerText()).trim()
    assert.deepEqual([lockup, title], [name, name])
    assert.ok(foot.startsWith(name))
    assert.equal(foot.includes('Lodge'), false)
  } finally {
    await browser.close()
  }
} finally {
  await stop()
  if (branded) await rm(branded, { recursive: true, force: true })
  await rm(persist, { recursive: true, force: true })
  // wrangler dev keeps its scratch (.wrangler/tmp) beside the config it runs, which here is the emitted Worker; the artifact producer refuses that folder in dist/server, so leave the build output as rer build wrote it.
  await rm('dist/server/.wrangler', { recursive: true, force: true })
}
