import { can, canSeeApplication, canSeeContact, isAdmin, managesVacancy } from '../core/access'
import type { State } from '../core/state'
import { currentHuman } from '../core/store'
import { now, oneOf, requireThat, text, type Actor, type Data } from '../core/types'

const reviewKind = 'application-email-review'
const exceptionStatuses = new Set(['failed', 'bounced', 'uncertain', 'sending'])
const isApplicationEmail = (mail: Data) => mail.kind === 'acknowledgment' || mail.kind === 'status'
const isHumanAdmin = (a: Actor) => !a.agent && isAdmin(a)

function canReviewJob(s: State, a: Actor, job: Data) {
  return isHumanAdmin(a) && !job.imported && managesVacancy(a, job) && can(s, a, job, 'contact')
}

function visibleCandidate(s: State, a: Actor, job: Data, mail: Data) {
  if (mail.vacancy !== job.id || !isApplicationEmail(mail)) return
  const app = s.find('application', mail.application)
  const person = app && s.find('candidate', app.candidate)
  const recipient = s.find('candidate', mail.candidate)
  if (!app || app.vacancy !== job.id || app.imported || !person || person.deleted || !recipient || recipient.deleted) return
  if (canSeeApplication(s, a, app) && canSeeContact(s, a, person) && (recipient.id === person.id || canSeeContact(s, a, recipient))) return person
}

function reviewableJob(s: State, a: Actor, id: unknown) {
  const job = s.find('vacancy', id)
  requireThat(job && canReviewJob(s, a, job), 'Vacancy not found', 404)
  return job
}

function eligibleReviewer(s: State, email: string, job: Data, mail: Data) {
  const reviewer = currentHuman(s, email)
  return reviewer && canReviewJob(s, reviewer, job) && visibleCandidate(s, reviewer, job, mail) ? reviewer : null
}

export function applicationEmailExceptions(s: State, a: Actor, vacancy: unknown) {
  const job = reviewableJob(s, a, vacancy)
  const members = s.all('member').filter(m => m.active && !m.agent && (m.owner || m.roles?.includes('admin')))
  const entries = s.all('application-email').flatMap(mail => {
    if (mail.vacancy !== job.id || !isApplicationEmail(mail)) return []
    const review = s.find(reviewKind, mail.id)
    const isException = exceptionStatuses.has(mail.status)
    if (!isException && !review) return []
    const candidate = visibleCandidate(s, a, job, mail)
    if (!candidate) return []
    const open = isException && !review?.resolution
    const reviewers = open ? members.flatMap(m => {
      const reviewer = eligibleReviewer(s, m.id, job, mail)
      return reviewer ? [{ email: reviewer.email, name: reviewer.name }] : []
    }).sort((x, y) => x.name.localeCompare(y.name) || x.email.localeCompare(y.email)) : []
    return [{ mail, review, open, reviewers, candidateName: candidate.name,
      version: exceptionVersion(s, mail.id) }]
  }).sort((x, y) => (y.mail.at ?? '').localeCompare(x.mail.at ?? '') || x.mail.id.localeCompare(y.mail.id))
  return { job, entries }
}

function exceptionVersion(s: State, id: string) {
  return JSON.stringify([s.revisionOf('application-email', id), s.revisionOf(reviewKind, id)])
}

export function reviewApplicationEmailException(s: State, a: Actor, input: Data) {
  const job = reviewableJob(s, a, input.vacancy), mail = s.find('application-email', input.attempt)
  requireThat(mail && visibleCandidate(s, a, job, mail), 'Email exception not found', 404)
  const previous = s.find(reviewKind, mail.id)
  requireThat(input.version === exceptionVersion(s, mail.id) && exceptionStatuses.has(mail.status) && !previous?.resolution,
    'This exception changed. Reload the queue before recording a review.', 409)
  const action = oneOf(input.action, ['assign', 'resolve'], 'Review action')
  const at = now()
  if (action === 'assign') {
    const reviewer = eligibleReviewer(s, text(input.reviewer, 'Reviewer', 320), job, mail)
    requireThat(reviewer, 'Choose a hiring admin with current access to this application', 403)
    if (previous?.assignedTo === reviewer.email) return
    s.put(reviewKind, mail.id, { application: mail.application, assignedTo: reviewer.email, assignedBy: a.email, assignedAt: at })
    s.audit(a, 'application-email-review-assigned', 'application:' + mail.application, { emailId: mail.id, assignedTo: reviewer.email })
  } else {
    requireThat(previous?.assignedTo === a.email, 'Only the assigned reviewer can resolve this exception', 403)
    const resolution = { note: text(input.note, 'Resolution', 1000), by: a.email, at }
    s.put(reviewKind, mail.id, { ...previous, resolution })
    s.audit(a, 'application-email-review-resolved', 'application:' + mail.application, { emailId: mail.id, deliveryStatus: mail.status })
  }
}

/** Review notes follow the same scope in the workspace and downloads as on the queue. */
export function applicationEmailReviewRecords(s: State, a: Actor) {
  if (!isHumanAdmin(a)) return []
  return s.all(reviewKind).filter(review => {
    const mail = s.find('application-email', review.id), job = mail && s.find('vacancy', mail.vacancy)
    return !!mail && !!job && canReviewJob(s, a, job) && !!visibleCandidate(s, a, job, mail)
  })
}
