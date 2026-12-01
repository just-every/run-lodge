import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { readDevKey, signInAs } from '../../src/modules/operator-auth/dev/sign-in-as.mjs'

const [mode, address] = process.argv.slice(2)
const origin = new URL(address)
assert.ok(['seed', 'check'].includes(mode), 'Use seed or check')
assert.ok(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.href === origin.origin + '/',
  'Use a loopback dev origin such as http://127.0.0.1:8787')

const answers = JSON.parse(await readFile(new URL('./setup-answers.example.json', import.meta.url), 'utf8'))
const name = answers.APP_NAME
const reviewerEmail = 'mia@harbour-vine.example'
const candidateEmail = 'alex@example.test'
const otherEmail = 'rowan@example.test'
const departmentName = 'Floor and bottle shop'
const draftTitle = 'Wine bar attendant'
const fixtureTitle = 'Wine bar attendant (local QA fixture)'
const intro = 'Pour thoughtful wines, help guests find a bottle and share what you love about Victorian producers.'
const stages = ['Phone chat', 'Service interview', 'Reference check']
const original = 'Synthetic résumé: explained a Victorian pinot to a first-time guest.\n'
const originalName = 'alex-resume.txt'
const restrictedName = 'synthetic-right-to-work.txt'
const business = {
  name, accommodationContact: 'adjustments@harbour-vine.example', timeZone: 'Australia/Melbourne',
  retentionDays: 180, jurisdiction: 'Victoria, Australia',
  privacyNotice: 'We use your application to assess you for this role and keep it for 180 days.',
}
const key = await readDevKey(process.cwd())
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
})

async function session(as) {
  const login = await signInAs({ origin: origin.origin, key, as, returnTo: '/app' })
  const context = await browser.newContext()
  await context.addCookies(login.cookies.map(cookie => ({ ...cookie, url: origin.origin })))
  const page = await context.newPage()
  const response = await page.goto(origin.origin + '/app')
  assert.equal(response.status(), 200, 'Open the workspace')
  if (new URL(page.url()).pathname === '/setup') {
    assert.equal(as, 'owner')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Finish setup' }).click()
  }
  await page.getByRole('navigation', { name: 'Workspace' }).waitFor()
  return { context, page }
}

async function get(context, path, status = 200) {
  const response = await context.request.get(origin.origin + path)
  assert.equal(response.status(), status, path)
  return response
}

async function post(context, path, data, status = 200) {
  const response = await context.request.post(origin.origin + path, { headers: { origin: origin.origin }, data })
  assert.equal(response.status(), status, path)
  return response.json()
}

const command = (context, op, data, status) => post(context, '/api/lodge/command/' + op, data, status)
const state = async context => (await get(context, '/api/lodge/state')).json()
const matches = async (context, q) => (await (await get(context, '/api/lodge/search?q=' + encodeURIComponent(q))).json()).results
const download = (context, part, id, status) => get(context, '/api/lodge/download/' + part + '/' + id, status)

try {
  const owner = await session('owner')
  const initial = await state(owner.context)
  assert.equal(initial.actor.email, answers.OWNER_EMAIL, 'Use the example installation owner')

  if (mode === 'seed') {
    assert.ok(!initial.vacancies.length && !initial.members.some(member => !member.owner),
      'Use a fresh example installation')
    const run = (op, data, status) => command(owner.context, op, data, status)
    await run('business', business)
    await run('careers-brand', {
      intro, primaryColor: answers.PRIMARY_COLOR, backgroundColor: '#fff9f1', textColor: '#2b1820',
    })
    const department = await run('department', { name: departmentName })
    const fitzroy = await run('office', { name: 'Fitzroy, Melbourne' })
    const carlton = await run('office', { name: 'Carlton, Melbourne' })
    await run('member', { email: reviewerEmail, name: 'Mia Tran', roles: ['interviewer'] })
    await run('member-org', { email: reviewerEmail, office: fitzroy.id })
    await assert.rejects(signInAs({ origin: origin.origin, key, as: reviewerEmail }), /HTTP 404/)
    await post(owner.context, '/api/lodge/invite', { email: reviewerEmail })

    async function prepareVacancy(title, office, currency) {
      const vacancy = await run('vacancy', {
        title, manager: answers.OWNER_EMAIL, headcount: 1, departmentId: department.id, officeId: office.id,
        location: office.name, workMode: 'onsite', employmentType: 'part-time',
        compensation: { currency, min: 3000, max: 3600, period: 'hour' },
        description: 'Welcome guests, pour by the glass and help people choose bottles to take home.',
      })
      await run('vacancy-stages', { id: vacancy.id, stages: stages.map(stage => ({ name: stage })) })
      await run('rubric', { id: vacancy.id, criteria: [{ name: 'Guest service', description: 'Explains a wine clearly and checks what the guest is looking for.' }] })
      const planned = await run('interview-plan', {
        id: vacancy.id, plan: [{ name: 'Wine service conversation', stageName: stages[1], durationMinutes: 30 }],
      })
      return planned
    }

    // Keep the real Melbourne pay terms in the draft. Published intake on this
    // release needs a separately labelled local fixture with USD terms.
    await prepareVacancy(draftTitle, carlton, 'AUD')
    const fixture = await prepareVacancy(fixtureTitle, fitzroy, 'USD')
    const approval = await run('request-vacancy-approval', { id: fixture.id, approver: answers.OWNER_EMAIL })
    await run('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Synthetic local intake rehearsal' })
    await run('publish', { id: fixture.id })

    const applicant = await browser.newContext()
    const published = (await state(owner.context)).vacancies.find(vacancy => vacancy.id === fixture.id)
    const applicationPage = await applicant.newPage()
    await applicationPage.goto(origin.origin + '/jobs/' + published.slug)
    await applicationPage.getByLabel('Full name').fill('Alex Silva')
    await applicationPage.getByLabel('Email', { exact: true }).fill(candidateEmail)
    await applicationPage.getByLabel(/^Resume \(/).setInputFiles({
      name: originalName, mimeType: 'text/plain', buffer: Buffer.from(original),
    })
    await applicationPage.locator('input[name="consent"]').check()
    await applicationPage.getByRole('button', { name: 'Submit application' }).click()
    await applicationPage.getByRole('heading', { name: 'Application received' }).waitFor()
    assert.ok((await applicationPage.title()).includes(name), 'The applicant receipt carries the setup brand')
    await applicant.close()

    const submitted = await state(owner.context)
    const candidate = submitted.candidates.find(row => row.email === candidateEmail)
    const application = submitted.applications.find(row => row.candidate === candidate.id)
    await run('candidate', {
      vacancy: fixture.id, name: 'Rowan Bell', email: otherEmail, source: 'Synthetic walk-in', consentBasis: 'application',
    })
    await run('document', {
      application: application.id, name: restrictedName, kind: 'right-to-work', mediaType: 'text/plain',
      base64: Buffer.from('Synthetic file used to check restricted access.').toString('base64'),
    })
    await run('assign-reviewers', { application: application.id, reviewers: [reviewerEmail] })
    const interview = await run('interview', {
      application: application.id, planItem: fixture.plan[0].id, participants: [reviewerEmail],
      slots: [new Date(Date.now() + 2 * 86400000).toISOString()], location: 'Fitzroy wine bar',
    })
    await run('schedule', { interview: interview.id, slot: 0 })
  }

  const workspace = await state(owner.context)
  assert.equal(workspace.business.name, name)
  assert.equal(workspace.business.timeZone, business.timeZone)
  const draft = workspace.vacancies.find(row => row.title === draftTitle)
  const fixture = workspace.vacancies.find(row => row.title === fixtureTitle)
  assert.deepEqual(draft.stages.map(stage => stage.name), stages)
  assert.equal(draft.compensation.currency, 'AUD')
  assert.equal(draft.department, departmentName)
  await owner.page.reload()
  await owner.page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Vacancies', exact: true }).click()
  await owner.page.getByRole('row').filter({ hasText: draftTitle }).filter({ hasText: departmentName }).first().waitFor()
  assert.ok((await matches(owner.context, departmentName)).some(row => row.id === draft.id && row.fields.includes('department')))
  const history = await (await download(owner.context, 'vacancy', draft.id)).json()
  assert.equal(history.vacancy.departmentId, draft.departmentId)
  assert.equal(history.vacancy.department, departmentName)
  const board = await owner.context.newPage()
  await board.goto(origin.origin + '/jobs')
  assert.ok((await board.title()).includes(name), 'Careers page carries the installation brand')
  await board.getByText(intro, { exact: true }).waitFor()
  await board.close()
  const brand = await get(owner.context, '/careers/brand.css')
  assert.ok((await brand.text()).includes(answers.PRIMARY_COLOR), 'Careers colour is restored')

  const candidate = workspace.candidates.find(row => row.email === candidateEmail)
  const application = workspace.applications.find(row => row.candidate === candidate.id)
  const resume = workspace.documents.find(row => row.name === originalName)
  const restricted = workspace.documents.find(row => row.name === restrictedName)
  assert.deepEqual(await (await download(owner.context, 'document', resume.id)).body(), Buffer.from(original))

  const reviewer = await session(reviewerEmail)
  const scoped = await state(reviewer.context)
  assert.equal(scoped.actor.email, reviewerEmail)
  assert.equal(scoped.actor.owner, false)
  assert.deepEqual(scoped.actor.roles, ['interviewer'])
  assert.deepEqual(scoped.applications.map(row => row.id), [application.id])
  assert.equal(scoped.candidates.find(row => row.id === candidate.id).email ?? null, null)
  assert.equal((await matches(reviewer.context, 'Rowan Bell')).length, 0)
  assert.ok(!scoped.documents.some(row => row.id === restricted.id))
  await download(reviewer.context, 'document', restricted.id, 404)
  await download(reviewer.context, 'vacancy', fixture.id, 404)
  await command(reviewer.context, 'business', business, 403)
  if (mode === 'seed') {
    const criterion = fixture.rubrics.at(-1).criteria[0].id
    const interview = workspace.interviews.find(row => row.application === application.id)
    await command(reviewer.context, 'scorecard', {
      application: application.id, interview: interview.id,
      ratings: { [criterion]: 4 }, evidence: { [criterion]: 'Asked about taste and budget, then explained two suitable wines.' },
      recommendation: 'strong-yes', takeaways: 'Clear, considerate guest service.', submit: true,
    })
  }
  assert.ok((await state(reviewer.context)).scorecards.some(row =>
    row.application === application.id && row.author === reviewerEmail && row.status === 'submitted'))
  console.log('Passed: applicant brand, department list/search/export, stages, original file and scoped interviewer scorecard.')
} finally {
  await browser.close()
}
