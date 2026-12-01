import { can, canSeeApplication, managesVacancy, requireApplication } from '../core/access'
import { blindFor } from '../core/blind'
import type { State } from '../core/state'
import { email, integer, now, requireThat, sha256, text, uid, type Actor, type Data } from '../core/types'
import { referenceAnswers } from './records'

export const MAX_REFEREES = 5
export const REFERENCE_LINK_DAYS = 7

export function onlineReferencesOpen(app: Data, vacancy: Data) {
  return app.status === 'active' && !app.imported && vacancy.status !== 'closed'
}

function applicationReactivation(app: Data) {
  return app.unmarkedSpam?.at(-1)?.unmarkedAt > (app.reopenedAt ?? '')
    ? app.unmarkedSpam.at(-1).unmarkedAt
    : app.reopenedAt
}

export function currentReferenceLink(app: Data, referee: Data) {
  return !!referee.invite?.hash && referee.invite.reactivatedAt === applicationReactivation(app)
}

export function canManageOnlineReferences(s: State, a: Actor, app: Data, vacancy: Data) {
  return !a.agent && !app.imported && !blindFor(s, a, app) && canSeeApplication(s, a, app)
    && managesVacancy(a, vacancy) && can(s, a, vacancy, 'contact')
}

function managedApplication(s: State, a: Actor, id: unknown) {
  const app = requireApplication(s, a, id), vacancy = s.get('vacancy', app.vacancy)
  requireThat(canManageOnlineReferences(s, a, app, vacancy), 'You cannot manage online references for this application', 403)
  requireThat(onlineReferencesOpen(app, vacancy), 'This application is closed to online references', 409)
  return app
}

export function requestReferences(s: State, a: Actor, b: Data) {
  const app = managedApplication(s, a, b.application)
  requireThat(b.stage === app.stage, 'The application stage changed; reload before requesting references', 409)
  const receipt = s.all('receipt').find(r => r.application === app.id)
  requireThat(receipt && s.find('receipt', receipt.id), 'Online references need a candidate account with an application receipt', 409)
  const questionnaire = s.get('reference-questionnaire', app.id)
  requireThat(!s.find('reference-request', app.id), 'Online references have already been requested', 409)
  const questionnaireVersion = questionnaire.versions.at(-1).version
  s.put('reference-request', app.id, {
    application: app.id, candidate: app.candidate, stage: app.stage, questionnaireVersion,
    requestedBy: a.email, requestedAt: now(), referees: [],
  })
  s.audit(a, 'online-references-requested', 'application:' + app.id, { stage: app.stage, questionnaireVersion })
  return { application: app.id, questionnaireVersion }
}

export function nominateReferee(s: State, a: Actor, app: Data, b: Data) {
  const request = s.get('reference-request', app.id)
  requireThat(onlineReferencesOpen(app, s.get('vacancy', app.vacancy)), 'This application is closed to online references', 409)
  requireThat(b.consentConfirmed === true, 'Confirm that the referee agreed to be contacted')
  requireThat(request.referees.length < MAX_REFEREES, 'This request already has the maximum number of referees', 409)
  const address = email(b.email, 'Referee email')
  requireThat(address !== a.email.toLowerCase(), 'Enter the referee’s email address')
  requireThat(!request.referees.some((r: Data) => r.email === address), 'This referee has already been nominated', 409)
  const referee = {
    id: uid(), name: text(b.name, 'Referee name', 200), email: address,
    relationship: text(b.relationship, 'Referee relationship', 500), consentRecordedAt: now(),
  }
  s.put('reference-request', request.id, { ...request, referees: [...request.referees, referee] })
  s.audit(a, 'reference-nominated', 'application:' + app.id, { referee: referee.id })
}

export async function issueReferenceLink(s: State, a: Actor, b: Data) {
  const app = managedApplication(s, a, b.application), request = s.get('reference-request', app.id)
  const referee = request.referees.find((r: Data) => r.id === b.referee)
  requireThat(referee, 'Referee not found', 404)
  requireThat(!s.find('reference-record', referee.id), 'This referee has already submitted answers', 409)
  const days = integer(b.days ?? REFERENCE_LINK_DAYS, 'Link lifetime in days', 1, 30)
  const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString()
  const token = uid() + uid()
  const invite = { hash: await sha256(token), expiresAt, reactivatedAt: applicationReactivation(app) }
  s.put('reference-request', request.id, {
    ...request, referees: request.referees.map((r: Data) => r.id === referee.id ? { ...r, invite } : r),
  })
  s.audit(a, 'reference-link-created', 'application:' + app.id, { referee: referee.id, expiresAt })
  return { path: '/candidate/reference/' + request.id + '/' + token, expiresAt }
}

export async function referenceInvitation(s: State, id: string, token: string) {
  requireThat(/^[\da-f-]{72}$/.test(token), 'This reference link is unavailable', 404)
  const request = s.find('reference-request', id), hash = await sha256(token)
  const referee = request?.referees.find((r: Data) => r.invite?.hash === hash)
  requireThat(request && referee, 'This reference link is unavailable', 404)
  requireThat(!s.find('reference-record', referee.id), 'Your reference has already been submitted', 409)
  const app = s.get('application', request.application)
  requireThat(currentReferenceLink(app, referee) && onlineReferencesOpen(app, s.get('vacancy', app.vacancy)), 'This reference link is no longer accepting answers', 410)
  requireThat(Date.now() < Date.parse(referee.invite.expiresAt), 'This reference link has expired', 410)
  const form = s.get('reference-questionnaire', app.id).versions.find((v: Data) => v.version === request.questionnaireVersion)
  requireThat(form, 'This reference link is unavailable', 404)
  return { app, referee, form }
}

export function submitReference(s: State, invitation: Awaited<ReturnType<typeof referenceInvitation>>, data: FormData) {
  const { app, referee, form } = invitation
  requireThat(data.get('consent') === 'yes', 'Confirm that you agree to submit this reference')
  data.delete('consent')
  requireThat([...data.keys()].length === form.questions.length, 'Answer exactly the questionnaire')
  const answers = referenceAnswers(form, Object.fromEntries(data))
  const submittedAt = now()
  const version = {
    version: 1, questionnaireVersion: form.version, method: 'online-submission',
    referee: { name: referee.name, email: referee.email, relationship: referee.relationship },
    nominatedWithConsentAt: referee.consentRecordedAt, consentConfirmedAt: submittedAt, at: submittedAt, answers,
  }
  s.put('reference-record', referee.id, { application: app.id, candidate: app.candidate, versions: [version] })
  s.audit(null, 'reference-answers-submitted', 'application:' + app.id, { referee: referee.id, questionnaireVersion: form.version })
}
