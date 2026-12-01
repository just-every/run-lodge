import type { State } from '../core/state'
import { requireThat, sha256, type Data } from '../core/types'
import { countSurveyInvitation, recordSurveyResponse, surveyDeadline, surveyExpiryBucket } from './records'

/** Candidate pages have already authorized the current receipt and candidate. */
export function portalSurvey(s: State, app: Data, candidate: Data) {
  if (app.imported || candidate.imported || candidate.contactPreference?.preference === 'none'
    || s.find('survey-consent', candidate.id)?.enabled === false) return
  const active = app.status === 'active'
  if (!active && !['withdrawn', 'rejected', 'hired'].includes(app.status)) return
  const trigger = active ? app.stage : app.status
  const survey = s.find('survey', app.vacancy + ':' + trigger)
  const vacancy = s.find('vacancy', app.vacancy)
  if (!survey?.enabled || survey.language !== (app.language ?? 'en') || !vacancy || vacancy.imported
    || (active && !vacancy.stages.some((stage: Data) => stage.id === trigger))) return

  // The first arrival fixes the window. Cycling through a stage or reopening
  // and closing again cannot offer another response after its receipt expires.
  const arrival = s.all('stage-event').filter(event => event.application === app.id && event.to === trigger)
    .sort((a, b) => a.at.localeCompare(b.at))[0]
  // Native stage transitions also update the application, which the receipt
  // lookup already fences. Fence the history row used for this deadline too.
  const reachedAt = Date.parse(s.find('stage-event', arrival?.id)?.at)
  if (!Number.isFinite(reachedAt)) return
  // Stop accepting portal answers when their anonymous aggregate bucket closes.
  const expiresAt = surveyExpiryBucket(surveyDeadline(candidate, reachedAt))
  if (Date.parse(expiresAt) <= Date.now()) return

  const id = survey.id + ':' + app.id
  const complete = !!s.find('survey-receipt', id)
  const previous = s.find('survey-invitation', id)
  if (previous?.status === 'sending') return
  const invitation = previous && previous.candidate === candidate.id && Date.parse(surveyExpiryBucket(previous.expiresAt)) > Date.now()
    && (previous.status === 'handed' || (previous.status === 'portal' && previous.version === survey.version)) ? previous : undefined
  // A handed invitation already counts in its own version. Use its reviewed
  // questions in both doors. A newly reviewed portal version requires opt-in.
  return { id, survey: invitation ?? survey, complete, invitation, expiresAt }
}

export const portalSurveyVersion = (offer: NonNullable<ReturnType<typeof portalSurvey>>) => sha256(offer.id + ':' + offer.survey.version)

export async function submitPortalSurvey(s: State, app: Data, candidate: Data, b: Data) {
  const offer = portalSurvey(s, app, candidate)
  requireThat(offer, 'This page is not available', 404)
  requireThat(!offer.complete, 'This survey was already answered', 409)
  requireThat(b.questionnaire === await portalSurveyVersion(offer), 'The survey changed; reload and try again', 409)
  if (b.action === 'share') {
    requireThat(offer.invitation, 'Opt in before answering this survey', 409)
    recordSurveyResponse(s, offer.invitation, b)
    return
  }
  requireThat(b.action === 'opt-in' && !offer.invitation, 'Choose to opt in to this survey')
  const { title, questions, language, version } = offer.survey
  const row = s.put('survey-invitation', offer.id, {
    survey: offer.survey.id, candidate: candidate.id, application: app.id, vacancy: app.vacancy,
    expiresAt: offer.expiresAt, status: 'portal', title, questions, language, version,
  })
  countSurveyInvitation(s, row, 'portal')
}
