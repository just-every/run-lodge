// Fresh checkouts and the public rer commands, as an owner would run them.
import { promisify } from 'node:util'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { BUSINESS } from './harness.mjs'

const source = resolve(new URL('..', import.meta.url).pathname)
const run = promisify(execFile)
const rer = join(source, 'node_modules', '.bin', 'rer')
const cliEnv = { ...process.env, PATH: dirname(process.execPath) + ':' + process.env.PATH, WRANGLER_SEND_METRICS: 'false', RER_SERVER_JOURNEY: '1' }

/** A plain local clone of the committed HEAD: no inherited dependencies, settings or data. */
export async function fresh() {
  const root = await mkdtemp(join(tmpdir(), 'lodge-clone-'))
  await run('git', ['clone', '--no-hardlinks', '--quiet', source, root])
  const { stdout } = await run('git', ['rev-parse', 'HEAD'], { cwd: root })
  return { root, head: stdout.trim() }
}

export async function freePort() {
  const s = createServer()
  await new Promise(r => s.listen(0, '127.0.0.1', r))
  const { port } = s.address()
  await new Promise(r => s.close(r))
  return port
}

// Never print sign-in URLs or tokens into logs.
const clean = text => text.replace(/^RER_OPEN .*$/gm, 'RER_OPEN [private sign-in URL omitted]').replace(/([?&#]token=)[^\s&]+/g, '$1[redacted]').replace(/(rer-dev=)[^\s&]+/g, '$1[redacted]')

export async function command(root, args, { expected = 0 } = {}) {
  const child = spawn(rer, args, { cwd: root, env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', c => { log += c })
  const code = await new Promise((ok, fail) => { child.once('error', fail); child.once('close', ok) })
  if (code !== expected) throw new Error(`rer ${args.join(' ')} exited ${code}, expected ${expected}:\n${clean(log).slice(-6000)}`)
  console.log(`rer ${args.join(' ')}: exit ${code}`)
  return clean(log)
}

export async function setup(root, port, company) {
  const answers = '.cache/lodge-browser-setup.json'
  await mkdir(join(root, '.cache'), { recursive: true })
  await writeFile(join(root, answers), JSON.stringify({
    APPLICANT_PRIVACY_NOTICE: BUSINESS.privacyNotice,
    ACCOMMODATION_CONTACT: BUSINESS.accommodationContact,
    APPLICANT_RETENTION_DAYS: String(BUSINESS.retentionDays),
    ...(company ? { company } : {}),
  }), { mode: 0o600 })
  return command(root, ['setup', '--owner-email', 'owner@example.test', '--port', String(port), '--answers', answers, '--non-interactive'])
}

export async function start(root, port, mode = 'dev') {
  const args = [mode, '--port', String(port)]
  if (mode === 'dev') args.push('--foreground')
  const child = spawn(rer, args, { cwd: root, env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', c => { output += c })
  const deadline = Date.now() + 15 * 60 * 1000
  while (!output.includes('RER_READY') && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${mode} exited: ${clean(output).slice(-4000)}`)
    await new Promise(r => setTimeout(r, 250))
  }
  const close = async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await new Promise(r => child.once('exit', r)) }
  }
  if (!output.includes('RER_READY')) { await close(); throw new Error(mode + ' did not become ready') }
  return { origin: `http://127.0.0.1:${port}`, close }
}

export async function report(dir, value) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'result.json'), JSON.stringify(value, null, 2) + '\n')
}
