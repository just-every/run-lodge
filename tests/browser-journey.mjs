// One vacancy from creation to an accepted offer, clicked through the real UI
// by each role in its own browser session, at one viewport width.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readDevKey, signInAs } from '../src/modules/operator-auth/dev/sign-in-as.mjs'

export async function session(browser, root, origin, as, width) {
  const key = await readDevKey(root)
  const login = await signInAs({ origin, key, as, returnTo: '/app' })
  const context = await browser.newContext({ viewport: { width, height: 1000 } })
  await context.addCookies(login.cookies.map(c => ({ ...c, url: origin })))
  const page = await context.newPage()
  await page.goto(origin + '/app')
  if (page.url().endsWith('/setup')) { await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Finish setup' }).click() }
  await page.getByRole('navigation', { name: 'Workspace' }).waitFor()
  return { context, page }
}

export async function api(context, origin, op, body) {
  const r = await context.request.post(origin + '/api/lodge/command/' + op, { headers: { origin }, data: body })
  const value = await r.json()
  assert.equal(r.status(), 200, JSON.stringify(value))
  return value
}

export async function current(context, origin) {
  const r = await context.request.get(origin + '/api/lodge/state')
  assert.equal(r.status(), 200)
  return r.json()
}

const tab = (page, name) => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click()
const saved = page => page.getByText('Saved.', { exact: true }).waitFor()
// The open application's record sits in tabs beside the board: Overview, Interviews, Scorecards, Decisions, Documents.
const record = (page, name) => page.getByRole('tab', { name, exact: true }).click()

export async function applicantSettingsJourney(owner, origin, business, widths) {
  const { context, page } = owner
  const title = 'Field coordinator'
  const noticeUrl = 'https://employer.example.test/applicant-privacy'
  const noticeField = page.getByLabel('Applicant privacy notice', { exact: false })
  const contactField = page.getByLabel('Accommodation contact', { exact: false })
  const retentionField = page.getByLabel('Applicant data retention period (days)', { exact: false })
  const saveBusiness = () => page.getByRole('button', { name: 'Save business settings' }).click()
  const run = (op, body) => api(context, origin, op, body)

  await page.getByRole('heading', { name: 'Welcome to Lodge' }).waitFor()
  assert.equal(await noticeField.inputValue(), business.privacyNotice)
  assert.equal(await contactField.inputValue(), business.accommodationContact)
  assert.equal(await retentionField.inputValue(), String(business.retentionDays))
  await page.getByLabel('Business name').fill(business.name)
  await noticeField.clear()
  await contactField.clear()
  await retentionField.clear()
  await saveBusiness()
  await page.getByRole('heading', { name: business.name }).waitFor()

  const event = await run('event', { name: 'Field recruiting fair', kind: 'career-fair', date: '2026-12-07', location: 'Brooklyn, NY' })
  assert.equal((await context.request.get(origin + '/events/' + event.token)).status(), 410)
  await page.reload()
  await tab(page, 'Events')
  const eventCard = page.getByRole('article', { name: event.name })
  await eventCard.getByText(/under People → Business before collecting attendee details/).waitFor()
  assert.equal(await eventCard.getByRole('button', { name: 'Save capture' }).count(), 0)

  const draft = await run('vacancy', { title, location: 'Brooklyn, NY', headcount: 1, compensation: { currency: 'USD', min: 9000000, max: 11000000, period: 'year' } })
  assert.equal(draft.status, 'draft')
  await run('rubric', { id: draft.id, criteria: [{ name: 'Site safety', description: 'Explains how they kept a site safe' }] })
  await run('interview-plan', { id: draft.id, plan: [{ name: 'Work review', stageName: 'Interview' }] })
  const approver = (await current(context, origin)).actor.email
  const approval = await run('request-vacancy-approval', { id: draft.id, approver })
  await run('decide-approval', { id: approval.id, decision: 'approved', reason: 'Budget reviewed', version: approval.version })

  const publishButton = page.getByRole('button', { name: 'Publish application page' })
  const openDraft = async () => {
    await page.reload()
    await tab(page, 'Vacancies')
    await page.getByRole('button', { name: 'Open ' + title }).click()
  }
  const refuse = async fields => {
    const message = 'Ask the owner to set the following under People → Business before publishing: ' + fields + '.'
    const apiResponse = await context.request.post(origin + '/api/lodge/command/publish', { headers: { origin }, data: { id: draft.id } })
    assert.equal(apiResponse.status(), 409)
    assert.deepEqual(await apiResponse.json(), { error: message })
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 })
      await openDraft()
      await publishButton.click()
      const alert = page.getByRole('alert').filter({ hasText: message })
      await alert.waitFor()
      assert.equal(await alert.textContent(), message)
      await fits(page, `Publication hold at ${width}px`)
    }
    assert.equal((await current(context, origin)).vacancies.find(v => v.id === draft.id).status, 'draft')
  }

  await refuse('applicant privacy notice, accommodation contact, applicant data retention period')
  await tab(page, 'People')
  await noticeField.fill(noticeUrl)
  await saveBusiness()
  await saved(page)
  await refuse('accommodation contact, applicant data retention period')
  await tab(page, 'People')
  await contactField.fill(business.accommodationContact)
  await saveBusiness()
  await saved(page)
  await refuse('applicant data retention period')
  await tab(page, 'People')
  await retentionField.fill(String(business.retentionDays))
  await saveBusiness()
  await saved(page)
  await openDraft()
  await publishButton.click()
  const link = page.getByRole('link', { name: /^\/jobs\// })
  await link.waitFor()

  const posting = await fetch(origin + await link.getAttribute('href'))
  assert.equal(posting.status, 200)
  const html = await posting.text()
  assert.ok(html.includes(`href="${noticeUrl}"`))
  assert.ok(html.includes(business.accommodationContact))
  assert.equal((await context.request.get(origin + '/events/' + event.token)).status(), 200)
  await run('unpublish', { id: draft.id, reason: 'The publishing check is complete' })
}

async function fits(page, label) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }))
  assert.ok(scroll <= width + 1, `${label}: no sideways scrolling (${scroll} > ${width})`)
}

async function shot(page, evidence, name, width) {
  await fits(page, name)
  await page.screenshot({ path: join(evidence, `${name}-${width}.png`), fullPage: true })
}

export async function journey(browser, root, origin, width, evidence) {
  const s = {}
  try {
    for (const as of ['manager', 'approver', 'interviewer']) s[as] = await session(browser, root, origin, as, width)
    const { manager, approver, interviewer } = s
    const title = `Site supervisor ${width}`, person = `Dana Whitfield ${width}`
    // Keep scheduled interviews ahead of the live browser clock so the calendar door remains visible.
    const futureDate = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
    const homeOf = async ({ context }) => {
      const response = await context.request.get(origin + '/api/lodge/home')
      assert.equal(response.status(), 200)
      return response.json()
    }

    // Manager: the vacancy, its rubric and plan, then an approval request.
    await tab(manager.page, 'Vacancies')
    await manager.page.getByText('New vacancy', { exact: true }).click()
    await manager.page.getByLabel('Job title').fill(title)
    await manager.page.getByLabel('Location').fill('Brooklyn, NY')
    await manager.page.getByLabel('Headcount').fill('1')
    await manager.page.getByLabel('Minimum pay').fill('90000')
    await manager.page.getByLabel('Maximum pay').fill('110000')
    await manager.page.getByLabel('Description applicants will read').fill('Run two residential sites safely and on schedule.')
    await manager.page.getByRole('button', { name: 'Create vacancy' }).click()
    await manager.page.getByRole('heading', { name: title }).waitFor()
    await manager.page.getByLabel('Criteria, one per line', { exact: false }).fill('Site safety: Describes how they ran safety on a past site\nScheduling: Explains a schedule they recovered')
    await manager.page.getByRole('button', { name: 'Save rubric version' }).click()
    await manager.page.getByText('(version 1)').waitFor()
    await manager.page.getByLabel('Interviews, one per line', { exact: false }).fill('Site walk | Interview | 60 | Site safety, Scheduling')
    await manager.page.getByRole('button', { name: 'Save interview plan' }).click()
    await manager.page.getByText('Site walk · Interview · 60 min').waitFor()
    await manager.page.getByLabel('Approver').selectOption('approver@dev.localhost')
    await manager.page.getByRole('button', { name: 'Request approval' }).click()
    await manager.page.getByText('awaiting approval').first().waitFor()
    await shot(manager.page, evidence, 'vacancy', width)

    // Approver: approves the exact terms.
    await approver.page.reload(); await tab(approver.page, 'Approvals')
    await approver.page.getByLabel('Decision').selectOption('approved')
    await approver.page.getByLabel('Reason').fill('Budgeted for this year')
    await shot(approver.page, evidence, 'approval', width)
    await approver.page.getByRole('button', { name: 'Record decision' }).click()
    await approver.page.getByText('Nothing is waiting for you.').waitFor()

    // Manager publishes; an applicant applies on the public page.
    await manager.page.reload(); await tab(manager.page, 'Vacancies')
    await manager.page.getByRole('button', { name: 'Open ' + title }).click()
    await manager.page.getByRole('button', { name: 'Publish application page' }).click()
    const link = manager.page.getByRole('link', { name: /^\/jobs\// })
    await link.waitFor()
    const slug = (await link.textContent()).trim()
    const applicant = await browser.newContext({ viewport: { width, height: 1000 } })
    const form = await applicant.newPage()
    await form.goto(origin + slug)
    await form.getByLabel('Full name').fill(person)
    await form.getByLabel('Email').fill(`dana${width}@example.test`)
    await form.getByLabel(/^Resume \(/).setInputFiles({ name: 'resume.txt', mimeType: 'text/plain', buffer: Buffer.from(`${person}\nSite supervisor 2018-2026\n`) })
    await form.getByLabel('I have read privacy notice', { exact: false }).check()
    await shot(form, evidence, 'application-page', width)
    await form.getByRole('button', { name: 'Submit application' }).click()
    await form.getByRole('heading', { name: 'Application received' }).waitFor()
    assert.match(await form.textContent('main'), /LDG-[0-9A-F]{8}/)
    await shot(form, evidence, 'receipt', width)
    await applicant.close()

    // Manager: reviewer, interview, schedule.
    await manager.page.reload(); await tab(manager.page, 'Applications')
    await manager.page.getByRole('button', { name: 'Open ' + person }).click()
    await manager.page.getByLabel('Reviewers (emails, comma separated)', { exact: false }).fill('interviewer@dev.localhost')
    await manager.page.getByRole('button', { name: 'Save reviewers' }).click(); await saved(manager.page)
    await record(manager.page, 'Interviews')
    await manager.page.getByText('Plan an interview', { exact: true }).click()
    // A select's accessible name includes its chosen option, so pick the plan field by name.
    await manager.page.locator('select[name="planItem"]').selectOption({ index: 1 })
    await manager.page.getByLabel('Interviewers (emails, comma separated)').fill('interviewer@dev.localhost')
    // Both widths use the same panellist on a shared checkout. Give each its own days.
    const days = width === 1440 ? [7, 8] : [9, 10]
    const proposedTimes = await manager.page.evaluate(offsets => offsets.map(days =>
      new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) + 'T10:00'), days)
    await manager.page.getByLabel('Proposed time 1').fill(proposedTimes[0])
    await manager.page.getByLabel('Proposed time 2').fill(proposedTimes[1])
    await manager.page.getByRole('button', { name: 'Propose interview' }).click(); await saved(manager.page)
    await manager.page.getByLabel('Confirmed time').selectOption('1')
    await manager.page.getByRole('button', { name: 'Schedule', exact: true }).click()
    await manager.page.getByRole('link', { name: 'Download calendar invitation (.ics)' }).waitFor()

    // HOME-001: follow the exact task and scorecard from the interviewer's work.
    const application = (await current(manager.context, origin)).applications.find(a => a.candidateName === person)
    const followUp = await api(manager.context, origin, 'task', { application: application.id, note: 'Bring the site notes', due: futureDate(7), owner: 'interviewer@dev.localhost' })
    const work = await homeOf(interviewer)
    await interviewer.page.goto(origin + work.tasks.find(t => t.id === followUp.id).link)
    const task = interviewer.page.locator('#task-' + followUp.id)
    await task.getByText('Bring the site notes').waitFor()
    await task.getByRole('button', { name: 'Done', exact: true }).click()
    await task.waitFor({ state: 'detached' })

    await interviewer.page.goto(origin + work.reviews.find(q => q.id === application.vacancy).link)
    const queue = interviewer.page.getByRole('region', { name: 'Review queue' })
    await queue.getByRole('button', { name: person }).waitFor()
    assert.equal(await queue.evaluate(el => el.getBoundingClientRect().top < innerHeight), true, 'the review link shows the queue in the viewport')

    await interviewer.page.reload(); await tab(interviewer.page, 'Overview')
    await interviewer.page.getByRole('link', { name: `Site walk with ${person}`, exact: false }).waitFor()
    await shot(interviewer.page, evidence, 'home', width)
    await interviewer.page.getByRole('link', { name: 'Scorecard for ' + person, exact: false }).click()
    await interviewer.page.getByRole('button', { name: 'Open ' + person, pressed: true }).waitFor()
    await interviewer.page.getByRole('tab', { name: 'Scorecards', selected: true }).waitFor()
    await interviewer.page.getByRole('heading', { name: 'Your scorecard', exact: false }).waitFor()

    // Interviewer: sees only this application and submits an independent scorecard.
    await interviewer.page.reload(); await tab(interviewer.page, 'Applications')
    await interviewer.page.getByRole('button', { name: 'Open ' + person }).click()
    await record(interviewer.page, 'Scorecards')
    await interviewer.page.getByLabel('Rating for Site safety', { exact: false }).selectOption('4')
    await interviewer.page.getByLabel('Evidence for Site safety').fill('Walked through daily toolbox talks and a near-miss log.')
    await interviewer.page.getByLabel('Recommendation').selectOption('strong-yes')
    await interviewer.page.getByLabel('Key take-aways').fill('Runs a safe site and says how.')
    await interviewer.page.getByLabel('Submit (you cannot change it afterwards)').check()
    await interviewer.page.getByRole('button', { name: 'Save scorecard' }).click()
    await interviewer.page.getByText('Your scorecard · Strong yes', { exact: false }).waitFor()
    await shot(interviewer.page, evidence, 'scorecard', width)
    // KIT-001: the interviewer opens the interview's kit from its invitation link at this width.
    const interviewerState = await current(interviewer.context, origin)
    const assignedApplication = interviewerState.applications.find(a => a.candidateName === person)
    const kitFor = interviewerState.interviews.find(i => i.application === assignedApplication?.id && i.status === 'scheduled')
    assert.ok(kitFor, 'the scheduled interview belongs to this application')
    await interviewer.page.goto(origin + '/app?kit=' + kitFor.id)
    await interviewer.page.getByRole('heading', { name: 'Interview kit: Site walk' }).waitFor()
    await interviewer.page.getByRole('heading', { name: 'What this interview assesses' }).waitFor()
    await shot(interviewer.page, evidence, 'kit', width)
    // NOTE-001: recording consent opens transcript editing and private rubric citations.
    await manager.page.clock.setFixedTime(new Date(Date.parse(kitFor.start) + (kitFor.durationMinutes + 1) * 60_000))
    await manager.page.goto(origin + '/app?application=' + kitFor.application)
    await record(manager.page, 'Interviews')
    const heldInterview = manager.page.getByRole('heading', { name: /^Site walk: / }).locator('..')
    await heldInterview.getByText(/^(held|awaiting scorecards)$/).waitFor()
    await heldInterview.getByRole('link', { name: 'Open interview kit' }).click()
    await interviewer.page.getByLabel('My decision about recording').selectOption('agreed')
    await interviewer.page.getByRole('button', { name: 'Save my consent decision' }).click()
    await interviewer.page.getByText(/— Agreed$/).waitFor()
    assert.equal(await interviewer.page.getByLabel('Timestamped transcript').count(), 0)
    await manager.page.getByLabel('Candidate’s decision about recording').selectOption('agreed')
    await manager.page.getByLabel('I confirmed that employer policy permits recording this interview').check()
    await manager.page.getByRole('button', { name: 'Save candidate decision' }).click()
    await manager.page.getByText('Candidate — Agreed', { exact: true }).waitFor()
    await interviewer.page.getByRole('button', { name: 'Refresh transcript review' }).click()
    const pasted = interviewer.page.getByLabel('Timestamped transcript')
    await pasted.fill('00:12 Candidate: I ran 15 toolbox talks.')
    await interviewer.page.getByRole('button', { name: 'Save transcript', exact: true }).click()
    const correction = interviewer.page.getByRole('button', { name: 'Save transcript correction' })
    await correction.waitFor()
    await pasted.fill('00:12 Candidate: I ran 50 toolbox talks.')
    await correction.click()
    await interviewer.page.getByLabel('Transcript passage').selectOption({ label: '00:12 Candidate: I ran 50 toolbox talks.' })
    await interviewer.page.getByLabel('Rubric criterion').selectOption({ label: 'Site safety' })
    await interviewer.page.getByRole('button', { name: 'Save cited private note' }).click()
    await interviewer.page.locator('blockquote').filter({ hasText: 'Candidate: I ran 50 toolbox talks.' }).waitFor()
    await shot(interviewer.page, evidence, 'transcript-review', width)
    await manager.page.getByLabel('Candidate’s decision about recording').selectOption('declined')
    await manager.page.getByRole('button', { name: 'Save candidate decision' }).click()
    await manager.page.getByText('Candidate — Declined', { exact: true }).waitFor()
    await interviewer.page.getByRole('button', { name: 'Refresh transcript review' }).click()
    await pasted.waitFor({ state: 'hidden' })
    assert.equal(await interviewer.page.getByText('Candidate: I ran 50 toolbox talks.', { exact: true }).count(), 0)
    await manager.page.clock.setFixedTime(new Date())
    await interviewer.page.goto(origin + '/app'); await interviewer.page.getByRole('navigation', { name: 'Workspace' }).waitFor()

    // PIPE-001: the panel's only scorecard is in, so the board flags a decision; a source filter stays saved for the manager.
    await manager.page.reload(); await tab(manager.page, 'Applications')
    const board = manager.page.getByRole('button', { name: 'Open ' + person })
    await board.getByText('All scorecards in · needs decision', { exact: true }).waitFor()
    await manager.page.getByLabel('Source', { exact: true }).selectOption('Application page'); await saved(manager.page)
    await manager.page.reload(); await tab(manager.page, 'Applications')
    assert.equal(await manager.page.getByLabel('Source', { exact: true }).inputValue(), 'Application page')
    await board.getByText('0 days in stage', { exact: false }).waitFor()
    await shot(manager.page, evidence, 'board', width)

    // Manager: release feedback, prepare the offer, request approval.
    await manager.page.reload(); await tab(manager.page, 'Applications')
    await manager.page.getByRole('button', { name: 'Open ' + person }).click()
    await record(manager.page, 'Scorecards')
    await manager.page.getByRole('button', { name: 'Release feedback to the panel' }).click(); await saved(manager.page)
    await record(manager.page, 'Decisions')
    await manager.page.getByText('Prepare an offer', { exact: true }).click()
    await manager.page.getByLabel('Start date').fill(futureDate(30))
    await manager.page.getByLabel('Pay', { exact: true }).fill('100000')
    await manager.page.getByRole('button', { name: 'Save offer' }).click(); await saved(manager.page)
    await manager.page.getByLabel('Approver').selectOption('approver@dev.localhost')
    await manager.page.getByRole('button', { name: 'Request offer approval' }).click(); await saved(manager.page)

    const requested = (await homeOf(approver)).approvals.find(a => a.subjectKind === 'offer')
    await approver.page.goto(origin + requested.link)
    const approval = approver.page.locator('#approval-' + requested.id)
    await approval.getByLabel('Decision').selectOption('approved')
    await approval.getByLabel('Reason').fill('Within the approved range')
    await approval.getByRole('button', { name: 'Record decision' }).click()
    await approver.page.getByText('Nothing is waiting for you.').waitFor()

    const offerWork = (await homeOf(manager)).offers.find(o => o.application === application.id)
    await manager.page.goto(origin + offerWork.link)
    const offer = manager.page.locator('#offer-' + offerWork.id)
    await manager.page.getByRole('tab', { name: 'Decisions', selected: true }).waitFor()
    await offer.getByLabel('Outcome').selectOption('accepted')
    await offer.getByLabel('Note', { exact: true }).fill('Accepted by phone')
    await offer.getByRole('button', { name: 'Record outcome' }).click()
    await manager.page.getByRole('link', { name: 'Recorded acceptance (JSON)' }).waitFor()
    await shot(manager.page, evidence, 'offer-accepted', width)

    const state = await current(manager.context, origin)
    const app = state.applications.find(a => a.candidateName === person)
    assert.equal(app.status, 'hired')
    assert.deepEqual(app.history.map(e => e.reason), ['Application received (Application page)', 'Offer accepted: Accepted by phone'])
    const seen = await current(interviewer.context, origin)
    assert.ok(seen.applications.every(a => a.reviewers.includes('interviewer@dev.localhost')), 'the interviewer sees only assigned applications')
    return { width, vacancy: title, application: app.id, status: app.status }
  } finally {
    for (const x of Object.values(s)) await x.context.close()
  }
}

const SCREENS = ['Overview', 'Vacancies', 'Applications', 'Candidates', 'Approvals', 'Proposals', 'Retention', 'Move in', 'People', 'Audit']

/** The owner's workspace screens and the public doors, each fitting the width without sideways scrolling. */
export async function screens(browser, root, origin, width, evidence) {
  const owner = await session(browser, root, origin, 'owner', width)
  try {
    for (const name of SCREENS) {
      await tab(owner.page, name)
      await owner.page.locator('nav[aria-label="Workspace"] button[aria-current="page"]', { hasText: name }).waitFor()
      await shot(owner.page, evidence, 'screen-' + name.toLowerCase().replace(/ /g, '-'), width)
    }
  } finally { await owner.context.close() }
  const visitor = await browser.newContext({ viewport: { width, height: 1000 } })
  try {
    const page = await visitor.newPage()
    for (const [path, name] of [['/', 'lobby'], ['/signin', 'signin'], ['/jobs', 'jobs']]) {
      const response = await page.goto(origin + path)
      assert.equal(response.status(), 200, path)
      await shot(page, evidence, 'public-' + name, width)
    }
  } finally { await visitor.close() }
}
