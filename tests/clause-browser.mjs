import { browserWidths } from './browser-widths.mjs'
// Narrow committed journeys for builder landings; the full fresh-install journey remains in browser.mjs.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fresh, command, setup, freePort, start } from './browser-runtime.mjs'
import { api, applicantSettingsJourney, current, journey, session } from './browser-journey.mjs'
import { BUSINESS } from './harness.mjs'

const { chromium } = await import(process.env.LODGE_PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.LODGE_PLAYWRIGHT_MODULE)).href : '@playwright/test')
const evidence = resolve(process.env.LODGE_EVIDENCE ?? '.cache/clause-browser')
await mkdir(evidence, { recursive: true })
const clone = await fresh()
let server, browser
try {
  await command(clone.root, ['install'])
  const port = await freePort()
  if (process.argv.includes('LDG-003')) {
    const applicantInputs = ['APPLICANT_PRIVACY_NOTICE', 'ACCOMMODATION_CONTACT', 'APPLICANT_RETENTION_DAYS']
    const blankAnswers = '.cache/blank-applicant-answers.json'
    await mkdir(join(clone.root, '.cache'), { recursive: true })
    await writeFile(join(clone.root, blankAnswers), JSON.stringify(Object.fromEntries(applicantInputs.map(name => [name, '']))), { mode: 0o600 })
    const missing = await command(clone.root, ['setup', '--owner-email', 'owner@example.test', '--port', String(port), '--answers', blankAnswers, '--non-interactive'], { expected: 3 })
    for (const name of applicantInputs) {
      assert.match(missing, new RegExp(`Headless setup needs these answers:[^\n]*\\b${name}\\b`))
    }
    assert.doesNotMatch(missing, /\bSETUP_TOKEN\b/)
  }
  const setupOutput = await setup(clone.root, port)
  if (process.argv.includes('LDG-003')) {
    assert.match(setupOutput, /Rer generates SETUP_TOKEN for the first owner claim/)
    const envFile = '.cache/offline-deploy.env'
    await writeFile(join(clone.root, envFile), 'CLOUDFLARE_ACCOUNT_ID=\nCLOUDFLARE_API_TOKEN=\nMAIL_PROVIDER=none\n', { mode: 0o600 })
    const plan = await command(clone.root, ['deploy', '--dry-run', '--env-file', envFile])
    assert.match(plan, /Supplied by rer, so do not put these in --env-file:\n(?: {4}[^\n]+\n)* {4}SETUP_TOKEN \(generated fresh for this deploy, retired after the owner claims the app\)/)
    assert.doesNotMatch(plan, /^\s*- SETUP_TOKEN\b/m)
    console.log('LDG-003: rer setup and offline deploy identify the generated setup token')
  }
  server = await start(clone.root, port)
  browser = await chromium.launch({ headless: true, executablePath: process.env.LODGE_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] })
  const owner = await session(browser, clone.root, server.origin, 'owner', 1440)
  try {
    const run = (op, body, context = owner.context) => api(context, server.origin, op, body)
    if (process.argv.includes('LDG-003')) await applicantSettingsJourney(owner, server.origin, BUSINESS, browserWidths)
    await run('business', BUSINESS)
    for (const [as, roles, name] of [['manager', ['manager'], 'Morgan Lee'], ['approver', ['approver'], 'Parker Jones'], ['interviewer', ['interviewer'], 'Ivy Chen']]) await run('member', { email: as + '@dev.localhost', roles, name })
    const options = { root: clone.root, origin: server.origin, run, evidence, ownerEmail: (await current(owner.context, server.origin)).actor.email }
    for (const clause of process.argv.slice(2)) {
      if (clause === 'TEAM-002') {
        const job = await run('vacancy', { title: 'Site supervisor', location: 'Brooklyn, NY', headcount: 1, manager: 'manager@dev.localhost', compensation: { currency: 'USD', min: 9000000, max: 11000000, period: 'year' } })
        await run('rubric', { id: job.id, criteria: [{ name: 'Safety', description: 'Explains safe site operations' }] })
        await run('interview-plan', { id: job.id, plan: [{ name: 'Work review', stageName: 'Interview' }] })
        const asked = await run('request-vacancy-approval', { id: job.id, approver: options.ownerEmail })
        await run('decide-approval', { id: asked.id, decision: 'approved', reason: 'Budget reviewed', version: asked.version })
        await run('publish', { id: job.id })
        await (await import('./notify-driver.mjs')).notifyPage(browser, { ...options, job })
        console.log(clause + ': own screens and end states passed at 1440 and 390')
        continue
      }
      if (clause === 'LDG-003') {
        for (const width of browserWidths) await journey(browser, clone.root, server.origin, width, evidence)
        console.log(clause + ': hiring journey passed at 1440 and 390')
        continue
      }
      const [file, fn] = ({ 'vacancy-preview': ['vacancy-preview-browser', 'vacancyPreviewPage'], 'CAL-004': ['candidate-itinerary-browser', 'candidateItineraryPage'], 'ASSESS-001': ['take-home-browser', 'takeHomePage'], 'COORD-001': ['coordination-case-browser', 'coordinationCasePage'], 'COORD-004': ['sourcing-proposal-browser', 'sourcingProposalPage'], 'CAL-002': ['interview-day-browser', 'interviewDayPage'], 'AUTO-001': ['workflow-chain-browser', 'workflowChainPage'], 'COORD-002': ['delay-analysis-browser', 'delayAnalysisPage'], 'INT-001': ['integrations-browser', 'integrationsPage'], 'REPORT-001': ['cohort-report-browser', 'cohortReportPage'], 'REPORT-005': ['analysis-workspace', 'analysisWorkspace'], 'CRM-004': ['crm-browser', 'crmWorkspace'], 'AUTO-002': ['reminders-browser', 'reminderWorkspace'], 'REPORT-004': ['surveys-driver', 'surveysWorkspacePage'], 'ATTR-001': ['careers-driver', 'careersPage'], 'ATTR-007': ['languages-driver', 'languagesPage'], 'ATTR-014': ['careers-draft-page', 'careersDraftPage'], 'CRM-003': ['referrals-driver', 'referralsPage'], 'INT-002': ['connectors-driver', 'connectorsPage'], 'CRM-001': ['talent-page', 'talentPage'], 'CAND-001': ['candidate-driver', 'candidatePage'], 'CAND-002': ['candidate-driver', 'candidateAccountPage'], 'CAND-003': ['candidate-driver', 'candidateBookingPage'] })[clause] ?? []
      if (!file) throw new Error('Name a supported clause')
      await (await import('./' + file + '.mjs'))[fn](browser, options)
      console.log(clause + ': own screens and end states passed at 1440 and 390')
    }
  } finally { await owner.context.close() }
} finally {
  await browser?.close(); await server?.close()
  await rm(clone.root, { recursive: true, force: true })
}
