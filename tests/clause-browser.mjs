import { browserWidths } from './browser-widths.mjs'
// Narrow committed journeys for builder landings; the full fresh-install journey remains in browser.mjs.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fresh, command, setup, freePort, start } from './browser-runtime.mjs'
import { api, applicantSettingsJourney, current, journey, session } from './browser-journey.mjs'
import { BUSINESS } from './harness.mjs'
import { readDevKey, signInAs } from '../src/modules/operator-auth/dev/sign-in-as.mjs'

const { chromium } = await import(process.env.LODGE_PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.LODGE_PLAYWRIGHT_MODULE)).href : '@playwright/test')
const evidence = resolve(process.env.LODGE_EVIDENCE ?? '.cache/clause-browser')
await mkdir(evidence, { recursive: true })
const clone = await fresh()
let server, browser
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.LODGE_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] })
  if (process.argv.includes('LDG-003')) {
    const companyClone = await fresh()
    let companyServer
    try {
      await command(companyClone.root, ['install'])
      const companyPort = await freePort()
      const company = { name: 'Northline Fixture Works', timeZone: 'America/Vancouver', currency: 'CAD',
        about: 'We build repairable lighting fixtures.', vacancies: [{ name: 'Bench Technician', headcount: 0 }] }
      await mkdir(join(companyClone.root, '.cache'), { recursive: true })
      const answers = '.cache/company-answers.json'
      const writeAnswers = () => writeFile(join(companyClone.root, answers), JSON.stringify({ OWNER_EMAIL: 'owner@example.test', company }), { mode: 0o600 })
      const args = ['setup', '--port', String(companyPort), '--answers', answers, '--non-interactive']
      await writeAnswers()
      const refused = await command(companyClone.root, args, { expected: 1 })
      assert.match(refused, /HTTP 400 \(invalid_company_setup\)/)
      assert.doesNotMatch(refused, /RER_SETUP_READY/)
      company.vacancies[0].headcount = 1
      await writeAnswers()
      await command(companyClone.root, args)
      companyServer = await start(companyClone.root, companyPort)
      const { origin } = companyServer
      const jobs = await fetch(origin + '/jobs')
      assert.equal(jobs.status, 200)
      const listing = await jobs.text()
      assert.match(listing, /Open roles at Northline Fixture Works/)
      assert.match(listing, /We build repairable lighting fixtures\./)
      assert.doesNotMatch(listing, /Bench Technician/)
      const key = await readDevKey(companyClone.root)
      const login = await signInAs({ origin, key, as: 'owner', returnTo: '/app' })
      const owner = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      try {
        await owner.addCookies(login.cookies.map(cookie => ({ ...cookie, url: origin })))
        const page = await owner.newPage()
        await page.goto(origin + '/app')
        assert.equal(new URL(page.url()).pathname, '/app')
        await page.getByRole('navigation', { name: 'Workspace' }).waitFor()
        const state = await current(owner, origin)
        assert.equal(state.business.name, company.name)
        assert.equal(state.business.retentionDays, null)
        assert.deepEqual(state.vacancies.map(job => [job.title, job.status, job.headcount]), [['Bench Technician', 'draft', 1]])
      } finally { await owner.close() }
    } finally {
      await companyServer?.close()
      await rm(companyClone.root, { recursive: true, force: true })
    }
  }
  await command(clone.root, ['install'])
  const port = await freePort()
  await setup(clone.root, port)
  server = await start(clone.root, port)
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
