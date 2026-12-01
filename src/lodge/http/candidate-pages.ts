import { candidateCalendar, ownItinerary } from '../candidate/itinerary'
import { isZone } from '../core/time'
import { backgroundAuthorizationPages } from '../background-checks/http'
import { candidateTakeHome, takeHomePages } from '../assessments/http'
import { bookableSlots, candidateBook, ownInterview } from '../candidate/booking'
import { times } from '../core/time'
import { answerRequest, preferences, PROGRESS, publishCandidateAccount, withdraw } from '../candidate/account'
import { beginEmail, confirmEmail } from '../candidate/email'
import { actorFor } from '../core/store'
import { requireAdmin, requireApplication } from '../core/access'
import { Hono, type Context } from 'hono'
import { operatorAuth, runtimeBindings, type Bindings } from '../../auth.server'
import { applicationCandidate, candidateActor, ownReceipt, ownReceipts } from '../candidate/access'
import { recoveryUi } from '../careers/recovery-copy'
import { load, save, signedIn } from '../core/store'
import { businessZone } from '../core/time'
import { Fault, requireThat, type Data } from '../core/types'
import { MAX_REFEREES, nominateReferee, onlineReferencesOpen, referenceInvitation, submitReference } from '../references/online'
import { translatedReceipt } from '../languages/forms'
import { submitPrivacyRequest } from '../records/privacy'
import { portalSurveyForm, portalSurveyLink } from '../surveys/forms'
import { portalSurvey, portalSurveyVersion, submitPortalSurvey } from '../surveys/portal'
import { esc, formBody, page } from './public'
import { privacyRequestForm, privacyRequestStatus } from './privacy-pages'

// Native email invitations/sign-in verify identity; candidates gain no Lodge membership.
// Receipt possession recovery remains public and receipt-only under ATTR-001.
// This private area exposes only receipts and PRIV-001 requests, only deliberately published progress; never internal hiring records or submitted evidence.
export const candidatePages = new Hono<{ Bindings: Bindings }>()
candidatePages.route('/', takeHomePages)
candidatePages.route('/', backgroundAuthorizationPages)
type C = Context<{ Bindings: Bindings }>
const base = (receipt: string) => '/candidate/receipts/' + encodeURIComponent(receipt)

candidatePages.onError(async error => {
  if (error instanceof Fault) {
    if (error.status === 401) return page('Sign in required', '<h1>Sign in required</h1><p>Your session has ended or you have not signed in.</p><p><a href="/signin?returnTo=%2Fcandidate">Sign in to your candidate account</a></p>', 401)
    if (error.status === 404) return page('Not available', '<h1>This page is not available</h1>', 404)
    return page('Not accepted', `<h1>That did not go through</h1><p role="alert">${esc(error.message)}</p>`, error.status)
  }
  return page('Error', '<h1>Something went wrong</h1><p>Nothing was saved. Please try again.</p>', 500)
})

async function context(c: C) {
  const session = await signedIn(c.req.raw, c.env)
  return { state: await load(c.env.DB), actor: candidateActor(session) }
}

async function signedPage(title: string, body: string, language = 'en') {
  const response = await page(title, body + '<form class="candidate-signout" method="post" action="/candidate/signout"><button type="submit">Sign out</button></form>', 200, undefined, language)
  const html = (await response.text()).replace('</head>', '<link rel="stylesheet" href="/lodge-candidate.css"></head>').replace('class="lodge-public"', 'class="lodge-public candidate-area"')
  return new Response(html, { status: response.status, headers: response.headers })
}

candidatePages.post('/candidate/signout', async c => {
  await signedIn(c.req.raw, c.env)
  const result = await operatorAuth(runtimeBindings(c.env)).signOut(c.req.raw)
  c.header('set-cookie', result.cookie)
  return c.redirect('/candidate', 303)
})

candidatePages.get('/candidate', async c => {
  const { state, actor } = await context(c)
  const receipts = ownReceipts(state, actor.email)
  const interviews = state.all('interview').filter(iv => iv.rebooking && iv.selfScheduling?.enabled).flatMap(iv => {
    const app = state.find('application', iv.application), candidate = app && applicationCandidate(state, app)
    return app?.status === 'active' && iv.status !== 'cancelled' && candidate?.email?.toLowerCase() === actor.email.toLowerCase()
      ? [`<li><a href="/candidate/interviews/${encodeURIComponent(iv.id)}">${esc(iv.title)}</a>${iv.rebooking.pending ? ' · Choose a new time' : ''}</li>`] : []
  })
  return signedPage('Your application receipts', `<h1>Your application receipts</h1><p>Signed in as ${esc(actor.email)}. Open your application to see updates the employer has shared. Internal employer records stay private.</p>${interviews.length ? `<h2>Interviews</h2><ul>${interviews.join('')}</ul>` : ''}${receipts.length ? `<ul>${receipts.map(r => `<li><a href="${base(r.id)}">${esc(r.vacancyTitle)} · ${esc(r.id)}</a></li>`).join('')}</ul>` : '<p>No application receipts are available for this email.</p>'}<p>You can also <a href="/jobs/receipt">recover a receipt with its private recovery code</a>.</p>`)
})

candidatePages.get('/candidate/receipts/:receipt', async c => {
  const { state, actor } = await context(c)
  const { receipt } = ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  const business = state.get('business', 'main')
  return signedPage('Your application receipt', translatedReceipt(receipt, business.accommodationContact, businessZone(business), receipt.language ?? 'en', receipt.recoveryCopy ?? recoveryUi(state, receipt.language).copy) + `<p><a href="${base(receipt.id)}/account">Your application</a></p><p><a href="${base(receipt.id)}/requests">Your privacy requests</a></p><p><a href="/candidate">All your receipts</a></p>`, receipt.language ?? 'en')
})

candidatePages.get('/candidate/receipts/:receipt/requests', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate } = ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  const path = base(receipt.id) + '/requests'
  const requests = state.all('data-request').filter(r => r.candidate === candidate.id && r.identity?.receipt === receipt.id)
  return signedPage('Your privacy requests', privacyRequestForm('', { name: candidate.name, email: actor.email, receipt: receipt.id }, path, true) + (requests.length ? `<h2>Requests for this receipt</h2><ul>${requests.map(r => `<li><a href="${path}/${encodeURIComponent(r.id)}">${esc(r.code)}</a></li>`).join('')}</ul>` : ''))
})

candidatePages.post('/candidate/receipts/:receipt/requests', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate } = ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  const data = await formBody(c)
  requireThat(!String(data.get('website') ?? '').trim(), 'This field must stay empty')
  // The form cannot nominate another person, receipt or identity. Only a request is recorded; fulfillment stays PRIV-001.
  const { record } = await submitPrivacyRequest(state, { type: data.get('type'), details: data.get('details'), name: candidate.name, email: actor.email, receipt: receipt.id }, true)
  await save(c.env.DB, state, actor)
  return c.redirect(base(receipt.id) + '/requests/' + encodeURIComponent(record.id), 303)
})

candidatePages.get('/candidate/receipts/:receipt/requests/:request', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate } = ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  const request = state.find('data-request', c.req.param('request'))
  requireThat(request && request.candidate === candidate.id && request.identity?.receipt === receipt.id, 'This page is not available', 404)
  return signedPage('Your privacy request', privacyRequestStatus(request) + `<p><a href="${base(receipt.id)}/account">Your application</a></p><p><a href="${base(receipt.id)}/requests">Your privacy requests</a></p>`)
})


const accountPath = (receipt: string) => base(receipt) + '/account'
function ownApplication(state: Awaited<ReturnType<typeof load>>, actor: ReturnType<typeof candidateActor>, id: string) {
  const own = ownReceipt(state, actor.email, id)
  return { ...own, app: state.get('application', own.receipt.application) }
}

function referenceNominations(request: Data, path: string, open: boolean) {
  const nominated = request.referees.map((r: Data) => `<li>${esc(r.name)} · ${esc(r.relationship)}</li>`).join('')
  const form = `<form method="post" action="${path}/references"><label>Referee name<input name="name" required maxlength="200" autocomplete="off"></label><label>Referee email<input name="email" type="email" required maxlength="254" autocomplete="off"></label><label>Professional relationship<input name="relationship" required maxlength="500"></label><label><input type="checkbox" name="consent" value="yes" required> This referee agreed to be contacted about my application.</label><button type="submit">Nominate referee</button></form>`
  return `<h2>References requested</h2>${nominated ? '<ul>' + nominated + '</ul>' : ''}${!open ? '<p>This request is closed.</p>' : request.referees.length < MAX_REFEREES ? '<p>Nominate people who can describe your work. Ask each person before sharing their contact details.</p>' + form : ''}`
}

candidatePages.get('/candidate/receipts/:receipt/account', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate, app } = ownApplication(state, actor, (c.req.param('receipt') ?? ''))
  const path = accountPath(receipt.id), account = app.candidateAccount
  const interviews = state.all('interview').filter(iv => iv.application === app.id && iv.selfScheduling).map(iv => `<li><a href="${base(receipt.id)}/interviews/${encodeURIComponent(iv.id)}">${esc(iv.title)}</a></li>`).join('')
  const takeHome = state.find('take-home', app.id)
  const survey = portalSurvey(state, app, candidate)
  const surveyLink = survey && !survey.complete ? portalSurveyLink(path + '/survey', survey.survey) : ''
  const authorizationLink = state.find('background-authorization', app.id) ? `<h2>Background-check authorization</h2><p><a href="${base(receipt.id)}/background-authorization">Review background-check authorization</a></p>` : ''
  const referenceRequest = state.find('reference-request', app.id)
  const references = referenceRequest ? referenceNominations(referenceRequest, path, onlineReferencesOpen(app, state.get('vacancy', app.vacancy))) : ''
  const takeHomeLink = takeHome && takeHome.application === app.id && takeHome.candidate === candidate.id
    ? `<h2>Take-home assignment</h2>${candidateTakeHome(state, app, takeHome).reminder}<p><a href="${base(receipt.id)}/take-home/${encodeURIComponent(takeHome.id)}">Open your take-home</a></p>`
    : ''
  const progress = app.candidateWithdrawnAt ? 'Withdrawn' : account?.progress ?? 'No progress update shared yet'
  const questions = (account?.requests ?? []).map((r: Record<string, any>) => `<section><h3>${esc(r.question)}</h3>${r.answeredAt ? `<p>Your answer: ${esc(r.answer)}</p><p>Received ${esc(r.answeredAt)}</p>` : app.status === 'active' ? `<form method="post" action="${path}/answer"><input type="hidden" name="request" value="${esc(r.id)}"><label>Your answer<textarea name="answer" required maxlength="5000"></textarea></label><button type="submit">Send answer</button></form>` : '<p>This request is closed.</p>'}</section>`).join('')
  return signedPage('Your application', `<h1>Your application</h1><p>${esc(receipt.vacancyTitle)}</p><h2>Progress</h2><p role="status">${esc(progress)}</p>${account?.message ? `<p>${esc(account.message)}</p>` : ''}<h2>Interviews</h2>${interviews ? `<ul>${interviews}</ul>` : '<p>No interview booking offered right now.</p>'}${app.status === 'active' && app.candidateItinerary?.enabled ? `<p><a href="${base(receipt.id)}/itinerary">${esc(app.candidateItinerary.copy.heading)}</a></p>` : ''}${takeHomeLink}${authorizationLink}${references}${surveyLink}<h2>Requested information</h2><p>Answers are additional information. Your submitted application stays unchanged. Do not include medical, monitoring or other sensitive information here.</p>${questions || '<p>Nothing requested right now.</p>'}<h2>Contact preferences</h2><form method="post" action="${path}/preferences"><label for="candidate-contact">Preferred contact</label><select id="candidate-contact" name="preference">${[['email','Email'],['phone','Phone'],['none','No optional contact']].map(([value,label]) => `<option value="${value}"${(candidate.contactPreference?.preference ?? 'email') === value ? ' selected' : ''}>${label}</option>`).join('')}</select><label><input type="checkbox" name="talentPool" value="yes"${candidate.consent?.talentPool ? ' checked' : ''}> You may contact me about other suitable roles.</label><button type="submit">Save contact preferences</button></form><h2>Email address</h2><p>${esc(candidate.email)}</p>${app.status === 'active' ? `<p>Changing your email needs a recent sign-in and confirmation sent to the new address. Other sessions and old sign-in links will end.</p><form method="post" action="${path}/email"><label>New email<input name="email" type="email" required maxlength="254" autocomplete="email"></label><button type="submit">Verify new email</button></form><h2>Withdraw application</h2><p>This closes this application and stops its pending contact. It does not delete your records or release legal holds.</p><form method="post" action="${path}/withdraw"><label><input type="checkbox" name="confirm" value="yes" required> I want to withdraw this application.</label><button type="submit">Withdraw application</button></form>` : '<p>This application is closed.</p>'}<p><a href="${base(receipt.id)}">Your original receipt</a></p>`)
})

candidatePages.get('/candidate/receipts/:receipt/account/survey', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate, app } = ownApplication(state, actor, c.req.param('receipt'))
  const offer = portalSurvey(state, app, candidate)
  requireThat(offer, 'This page is not available', 404)
  const { survey, invitation, complete } = offer
  return signedPage(survey.title, portalSurveyForm(accountPath(receipt.id), survey, await portalSurveyVersion(offer), !!invitation, complete), survey.language)
})

candidatePages.post('/candidate/receipts/:receipt/account/survey', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate, app } = ownApplication(state, actor, c.req.param('receipt'))
  await submitPortalSurvey(state, app, candidate, Object.fromEntries(await formBody(c)))
  await save(c.env.DB, state, actor)
  return c.redirect(accountPath(receipt.id) + '/survey', 303)
})

for (const action of ['answer', 'preferences', 'withdraw', 'email'] as const) candidatePages.post('/candidate/receipts/:receipt/account/' + action, async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate, app } = ownApplication(state, actor, (c.req.param('receipt') ?? ''))
  const data = await formBody(c)
  if (action === 'email') {
    const outcome = await beginEmail(c.env, state, actor, candidate, { ...app, receiptForChange: receipt.id }, data.get('email'))
    return signedPage('Check your new email', `<h1>Check your new email</h1><p>${outcome === 'handed' ? 'Confirmation was handed to the mail provider. Open it while signed in to this candidate account.' : 'The mail attempt failed. No email change was made; wait one minute before trying again.'}</p><p><a href="${accountPath(receipt.id)}">Your application</a></p>`)
  }
  if (action === 'answer') answerRequest(state, actor, app, { request: data.get('request'), answer: data.get('answer') })
  if (action === 'preferences') preferences(state, actor, candidate, { preference: data.get('preference'), talentPool: data.get('talentPool') })
  if (action === 'withdraw') withdraw(state, actor, app, data.get('confirm'))
  await save(c.env.DB, state, actor)
  return c.redirect(accountPath(receipt.id), 303)
})

candidatePages.post('/candidate/receipts/:receipt/account/references', async c => {
  const { state, actor } = await context(c)
  const { receipt, app } = ownApplication(state, actor, c.req.param('receipt'))
  const data = await formBody(c)
  nominateReferee(state, actor, app, {
    name: data.get('name'), email: data.get('email'), relationship: data.get('relationship'), consentConfirmed: data.get('consent') === 'yes',
  })
  await save(c.env.DB, state, actor)
  return c.redirect(accountPath(receipt.id), 303)
})

const refereePath = '/candidate/reference/:request/:token'
candidatePages.get(refereePath, async c => {
  requireThat(new URL(c.req.url).origin === runtimeBindings(c.env).AUTH_ORIGIN, 'Invalid host', 403)
  const state = await load(c.env.DB)
  const { app, referee, form } = await referenceInvitation(state, c.req.param('request'), c.req.param('token'))
  const candidate = state.get('candidate', app.candidate), business = state.get('business', 'main')
  const expires = times(businessZone(business)).stamped(referee.invite.expiresAt)
  const questions = form.questions.map((q: Data) => `<label>${esc(q.text)}<textarea name="${esc(q.id)}" required maxlength="8000"></textarea></label>`).join('')
  return page('Private reference questionnaire', `<h1>Private reference questionnaire</h1><p>${esc(business.name)} requests a professional reference for ${esc(candidate.name)}.</p><p>This form is for ${esc(referee.name)}. Questionnaire version ${form.version}. Submit by ${esc(expires)}.</p><form method="post">${questions}<label><input type="checkbox" name="consent" value="yes" required> I am the named referee and agree to share these answers with the hiring team.</label><button type="submit">Submit reference</button></form>`)
})

candidatePages.post(refereePath, async c => {
  const origin = runtimeBindings(c.env).AUTH_ORIGIN
  requireThat(new URL(c.req.url).origin === origin && c.req.header('origin') === origin && c.req.header('sec-fetch-site') !== 'cross-site', 'Submit this form from its own page', 403)
  requireThat(Number(c.req.header('content-length') ?? 0) <= 2_000_000, 'Reference submission is too large', 413)
  const data = await formBody(c), state = await load(c.env.DB)
  const invitation = await referenceInvitation(state, c.req.param('request'), c.req.param('token'))
  submitReference(state, invitation, data)
  await save(c.env.DB, state, null)
  return page('Reference received', '<h1>Reference received</h1><p>Thank you. Your answers have been shared with the authorized hiring team.</p>')
})

candidatePages.get('/candidate/receipts/:receipt/email/confirm', async c => {
  const { state, actor } = await context(c)
  ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  return signedPage('Confirm your new email', `<h1>Confirm your new email</h1><p>Confirm only if you requested this change and opened the message at your new address.</p><form method="post"><input type="hidden" name="token" value="${esc(c.req.query('token'))}"><button type="submit">Confirm email change</button></form>`)
})
candidatePages.post('/candidate/receipts/:receipt/email/confirm', async c => {
  const { state, actor } = await context(c)
  const { receipt, candidate } = ownReceipt(state, actor.email, (c.req.param('receipt') ?? ''))
  await confirmEmail(c.env, state, actor, candidate, (await formBody(c)).get('token'))
  return c.redirect(accountPath(receipt.id), 303)
})

async function employerContext(c: C) {
  const session = await signedIn(c.req.raw, c.env), state = await load(c.env.DB)
  const actor = actorFor(session, state)
  requireThat(!actor.agent, 'Only a person can publish candidate updates', 403)
  requireAdmin(actor)
  const app = requireApplication(state, actor, c.req.param('application') ?? '')
  return { state, actor, app }
}
candidatePages.get('/candidate/employer/:application', async c => {
  const { app } = await employerContext(c)
  const account = app.candidateAccount
  return signedPage('Candidate updates', `<h1>Candidate updates</h1><p>Only this published update and the questions below reach the candidate. Internal stages and notes stay private.</p>${app.status === 'active' ? `<form method="post"><label for="candidate-progress">Published progress</label><select id="candidate-progress" name="progress">${PROGRESS.map(p => `<option${account?.progress === p ? ' selected' : ''}>${p}</option>`).join('')}</select><label>Message to candidate<textarea name="message" maxlength="2000">${esc(account?.message)}</textarea></label><label>Request additional information (optional)<textarea name="request" maxlength="1000"></textarea></label><p>Request only ordinary application or scheduling information. Use the existing restricted channels for sensitive information.</p><button type="submit">Publish candidate update</button></form>` : '<p>This application is closed.</p>'}<h2>Requested information</h2>${(account?.requests ?? []).map((r: Record<string, any>) => `<h3>${esc(r.question)}</h3><p>${r.answeredAt ? esc(r.answer) : 'Awaiting answer'}</p>`).join('') || '<p>No requests yet.</p>'}<p><a href="/app">Back to Lodge</a></p>`)
})
candidatePages.post('/candidate/employer/:application', async c => {
  const { state, actor, app } = await employerContext(c), data = await formBody(c)
  publishCandidateAccount(state, actor, { application: app.id, progress: data.get('progress'), message: data.get('message'), request: data.get('request') })
  await save(c.env.DB, state, actor)
  return c.redirect('/candidate/employer/' + encodeURIComponent(app.id), 303)
})


for (const path of ['/candidate/receipts/:receipt/interviews/:interview', '/candidate/interviews/:interview']) {
  async function bookingContext(c: C) {
    const { state, actor } = await context(c), receiptId = c.req.param('receipt')
    const own = receiptId ? ownApplication(state, actor, receiptId) : null
    return { state, actor, receipt: own?.receipt, ...ownInterview(state, actor, c.req.param('interview') ?? '', own?.app) }
  }
  candidatePages.get(path, async c => {
    const { state, receipt, app, iv } = await bookingContext(c)
    const zone = iv.rebooking?.request.candidateTimezone ?? iv.timezone
    const choices = bookableSlots(state, app, iv), clock = times(zone)
    const rebook = iv.status !== 'cancelled' && iv.rebooking?.pending
    const current = iv.status === 'scheduled' ? 'Booked: ' + clock.stamped(iv.start)
      : iv.status === 'cancelled' ? 'Canceled' : rebook ? 'Your previous time is no longer booked. Choose a new interview time.' : 'Choose an interview time'
    const action = rebook ? 'Rebook interview' : iv.status === 'scheduled' ? 'Reschedule interview' : 'Book interview'
    const generation = iv.rebooking ? `<input type="hidden" name="rebooking" value="${esc(state.revisionOf('interview', iv.id))}">` : ''
    const form = choices.length ? `<form method="post"><input type="hidden" name="previousStart" value="${esc(iv.start)}">${generation}<label for="candidate-interview-time">Interview time</label><select id="candidate-interview-time" name="start" required>${choices.map(x => `<option value="${esc(x.start)}"${iv.start === x.start ? ' selected' : ''}>${esc(clock.stamped(x.start))}</option>`).join('')}</select><button type="submit">${action}</button></form>` : '<p>No available times right now. Please contact the employer.</p>'
    return signedPage('Your interview', `<h1>Your interview</h1><p>${esc(iv.title)}</p><p>${iv.durationMinutes} minutes · ${esc(zone)}</p><p>${esc(iv.location || 'Location to be confirmed')}</p><p role="status">${esc(current)}</p>${form}<p>Times use availability recorded in Lodge. Connected calendars and invitations are handled separately.</p><p><a href="${receipt ? accountPath(receipt.id) : '/candidate'}">${receipt ? 'Your application' : 'Your interviews'}</a></p>`)
  })
  candidatePages.post(path, async c => {
    const { state, actor, receipt, app, iv } = await bookingContext(c), data = await formBody(c)
    candidateBook(state, actor, app, iv, { start: data.get('start'), previousStart: data.get('previousStart'), rebooking: data.get('rebooking') })
    await save(c.env.DB, state, actor)
    return c.redirect((receipt ? base(receipt.id) : '/candidate') + '/interviews/' + encodeURIComponent(iv.id), 303)
  })
}


for (const suffix of ['', '/calendar.ics', '/notices/:notice/calendar.ics']) candidatePages.get('/candidate/receipts/:receipt/itinerary' + suffix, async c => {
  const { state, actor } = await context(c)
  const { receipt, app } = ownApplication(state, actor, c.req.param('receipt') ?? '')
  const view = await ownItinerary(state, app), copy = view.copy
  const zone = c.req.query('zone') ?? 'UTC'
  requireThat(isZone(zone), 'Choose a valid time zone')
  if (suffix) {
    const noticeId = c.req.param('notice')
    const notice = view.notices.find(item => item.noticeId === noticeId)
    requireThat(suffix === '/calendar.ics' || notice, 'This page is not available', 404)
    const calendar = notice ? { ...view, version: notice.version, at: notice.at, sessions: [notice] } : view
    const filename = notice ? 'interview-notice.ics' : 'interview-itinerary.ics'
    return new Response(candidateCalendar(calendar, zone), { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })
  }
  const path = base(receipt.id) + '/itinerary'
  const zoneQuery = '?zone=' + encodeURIComponent(zone)
  const format = new Intl.DateTimeFormat(view.language, { timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  const stamp = (iso: string) => `<time datetime="${esc(iso)}">${esc(format.format(new Date(iso)))}</time>`
  const range = (iv: Data) => `${stamp(iv.start)} – ${stamp(new Date(Date.parse(iv.start) + iv.durationMinutes * 60000).toISOString())}`
  const notices = view.notices.map(notice => `<article aria-labelledby="notice-${notice.noticeId}"><h3 id="notice-${notice.noticeId}">${esc(copy[notice.state])} · ${esc(notice.title)}</h3><p>${range(notice)}</p><p><a href="${path}/notices/${notice.noticeId}/calendar.ics${zoneQuery}">${esc(copy.download)}</a></p></article>`).join('')
  const sessions = view.sessions.map((iv: Data) => `<section aria-label="${esc(iv.title)}"><h2>${esc(iv.title)}</h2><p role="status">${esc(copy[iv.state])}</p><p>${range(iv)}</p><p>${iv.durationMinutes} ${esc(copy.minutes)}</p><p>${esc(iv.location)}</p>${iv.panel.length ? `<ul>${iv.panel.map((p: Data) => `<li>${esc(p.name)} · ${esc(p.title)}</li>`).join('')}</ul>` : ''}</section>`).join('')
  return signedPage(copy.heading, `<h1>${esc(copy.heading)}</h1><form method="get"><label>${esc(copy.zone)}<input name="zone" value="${esc(zone)}" required maxlength="80"></label><button type="submit">${esc(copy.applyZone)}</button></form><p>${esc(zone)}</p>${sessions}<p><a href="${path}/calendar.ics${zoneQuery}">${esc(copy.download)}</a></p>${notices ? `<section aria-labelledby="interview-notices"><h2 id="interview-notices">${esc(copy.noticeHeading)}</h2>${notices}</section>` : ''}<p>${esc(copy.boundary)}</p><p><a href="${accountPath(receipt.id)}">${esc(copy.back)}</a></p>`, view.language)
})
