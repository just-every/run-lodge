import type { State } from '../core/state'
import { requireThat, sha256, type Data } from '../core/types'
import { contactable, countSurveyInvitation, recordSurveyResponse, surveyExpiryBucket, surveyTriggerCutoff } from './records'

/** Candidate pages have already authorized the current receipt and candidate. */
export function portalSurvey(s: State, app: Data, candidate: Data) {
  if (app.imported || candidate.imported || candidate.surveyContactDeclined || candidate.contactPreference?.preference === 'none'
    || s.find('survey-consent', candidate.id)?.enabled === false) return
  const active = app.status === 'active'
  if (!active && !['withdrawn', 'rejected', 'hired'].includes(app.status)) return
  const trigger = active ? app.stage : app.status
  const survey = s.find('survey', app.vacancy + ':' + trigger)
  const vacancy = s.find('vacancy', app.vacancy)
  if (!survey?.portalEnabled || survey.language !== (app.language ?? 'en') || !vacancy || vacancy.imported
    || (active && !vacancy.stages.some((stage: Data) => stage.id === trigger))) return

  const expiresAt = surveyTriggerCutoff(s, app, candidate, trigger)
  if (!expiresAt || Date.parse(expiresAt) <= Date.now()) return

  const id = survey.id + ':' + app.id
  const complete = !!s.find('survey-receipt', id)
  const previous = s.find('survey-invitation', id)
  if (previous?.status === 'sending') return
  const current = previous && previous.candidate === candidate.id && previous.version === survey.version
    && Date.parse(surveyExpiryBucket(previous.expiresAt)) > Date.now() ? previous : undefined
  // Reuse a counted handoff only when its reviewed version and consent are current.
  const invitation = current && (current.status === 'portal' || current.status === 'handed' && contactable(s, candidate)) ? current : undefined
  return { id, survey, complete, invitation, expiresAt, priorOptIn: current?.status === 'portal-declined' ? current : undefined }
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
    expiresAt: offer.priorOptIn?.expiresAt ?? offer.expiresAt, status: 'portal', title, questions, language, version,
  })
  if (!offer.priorOptIn) countSurveyInvitation(s, row, 'portal')
}
