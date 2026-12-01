import { requireCurrentCandidateUpdate } from '../agents/candidate-updates'
import type { State } from '../core/state'
import { canReviewRejection, requireApplication, requireCan, requireManages } from '../core/access'
import { blindFor } from '../core/blind'
import { email, now, oneOf, requireThat, text, uid, type Actor, type Data } from '../core/types'
import { approvedNow, requestApproval } from './approvals'
import { requireCurrentTemplateRecipient } from './message-templates'
import { emailState, rejectionSubject, rejectionUnavailable } from './rejections'

// Flow 10: candidate messages are drafted, approved as exact text, then
// downloaded as an .eml file to send from the business's own mailbox. Lodge
// sends nothing in this release, and never reports a message as delivered.

export const PURPOSES = ['acknowledgement', 'interview-invitation', 'availability-request', 'reminder', 'rejection', 'offer', 'other'] as const

/** A message goes to the candidate's email, so drafting, approving and downloading it need "see contact details" on the job (OPS-004). */
export function requireMessageContact(s: State, a: Actor, app: Data) {
  const vacancy = s.get('vacancy', app.vacancy)
  requireManages(a, vacancy)
  requireCan(s, a, vacancy, 'contact')
  requireThat(app.status !== 'imported' && !vacancy.imported, 'Imported application history does not grant a basis to contact the candidate', 409)
}

/** Recheck the live choice even for an approved draft made before consent was withdrawn. */
function emailAllowed(s: State, app: Data) {
  const candidate = s.get('candidate', app.candidate)
  requireThat(!candidate.contactPreference || candidate.contactPreference.preference === 'email', 'The candidate has withdrawn email contact permission', 409)
}

export function message(s: State, a: Actor, b: Data) {
  const app = requireApplication(s, a, b.application)
  requireMessageContact(s, a, app)
  requireThat(app.status !== 'imported', 'Imported applications are history and cannot be contacted', 409)
  emailAllowed(s, app)
  requireThat(!app.candidateWithdrawnAt, 'This candidate withdrew; no further messages or sequence', 409)
  const candidate = s.get('candidate', app.candidate)
  // MIG-008: people moved in from another system are not contactable until the employer records a basis.
  requireThat(!app.activated || app.contactBasis?.basis === 'application', 'Record a basis for contacting people moved in from another system before drafting a message to them', 409)
  const fields = {
    application: app.id, purpose: oneOf(b.purpose, PURPOSES, 'Purpose'),
    to: email(b.to ?? candidate.email, 'Recipient'), subject: text(b.subject, 'Subject', 200), body: text(b.body, 'Message', 20000),
  }
  if (b.id) {
    const current = s.get('message', b.id)
    requireCurrentCandidateUpdate(s, a, current)
    requireThat(current.application === app.id, 'That message belongs to another application')
    requireThat(!current.rejection, 'Scheduled rejection text is frozen', 409)
    const record = s.put('message', current.id, { ...current, ...fields, editedBy: a.email, editedAt: now() })
    s.audit(a, 'message-edited', 'message:' + current.id)
    return record
  }
  const record = s.put('message', uid(), { ...fields, draftedBy: a.email, draftedAt: now(), downloads: [] })
  s.audit(a, 'message-drafted', 'message:' + record.id, { purpose: record.purpose })
  return record
}

function requireReviewableRejection(s: State, a: Actor, app: Data, scheduled: Data) {
  requireThat(canReviewRejection(s, a, app), 'Rejection email not found', 404)
  const reason = rejectionUnavailable(s, app, scheduled)
  requireThat(!reason, reason ?? '', 409)
}

/** Bind a single ordinary message approval to the frozen rejection record. */
export async function requestRejectionApproval(s: State, a: Actor, b: Data) {
  const scheduled = s.get('rejection-email', b.id)
  const app = requireApplication(s, a, scheduled.application)
  requireReviewableRejection(s, a, app, scheduled)
  const existing = s.find('message', scheduled.id)
  if (existing) {
    requireThat(existing.rejection?.id === scheduled.id, 'The rejection no longer matches the scheduled text', 409)
    return requestMessageApproval(s, a, b)
  }
  const { to, subject, body } = scheduled
  const record = s.put('message', scheduled.id, {
    application: app.id, purpose: 'rejection', to, subject: rejectionSubject(subject), body, rejection: { id: scheduled.id, language: scheduled.language ?? 'en' },
    draftedBy: a.email, draftedAt: now(), downloads: [],
  })
  s.audit(a, 'message-drafted', 'message:' + record.id, { purpose: record.purpose })
  return requestApproval(s, a, 'message', record, b.approver)
}

export function requireCurrentRejection(s: State, a: Actor, m: Data, app: Data, download = false) {
  if (!m.rejection) return
  const scheduled = s.get('rejection-email', m.rejection.id)
  requireReviewableRejection(s, a, app, scheduled)
  requireThat(scheduled.application === app.id && m.to === scheduled.to && rejectionSubject(m.subject) === rejectionSubject(scheduled.subject) && m.body === scheduled.body
    && m.rejection.language === (scheduled.language ?? 'en'), 'The rejection no longer matches the scheduled text', 409)
  if (download) requireThat(emailState(scheduled) === 'due-not-sent', 'The rejection email is not due yet', 409)
}

export async function requestMessageApproval(s: State, a: Actor, b: Data) {
  const m = s.get('message', b.id)
  const app = requireApplication(s, a, m.application)
  requireMessageContact(s, a, app)
  emailAllowed(s, app)
  requireThat(!app.candidateWithdrawnAt, 'This candidate withdrew; no further messages or sequence', 409)
  requireCurrentTemplateRecipient(s, m, app)
  requireCurrentCandidateUpdate(s, a, m)
  requireCurrentRejection(s, a, m, app)
  if (m.templateDraft) requireThat(!blindFor(s, a, app), 'Reveal this application before reviewing a contact draft', 409)
  return requestApproval(s, a, 'message', m, b.approver)
}

const header = (v: string) => v.replace(/[\r\n]+/g, ' ')
function subjectHeader(subject: string) {
  const value = header(subject)
  if (value.length <= 69 && /^[\x20-\x7e]*$/.test(value)) return value
  const encoder = new TextEncoder()
  const words: string[] = []
  let bytes: number[] = []
  // An encoded word stays within 75 characters and never splits a UTF-8 character.
  const word = () => `=?UTF-8?B?${btoa(String.fromCharCode(...bytes))}?=`
  for (const character of value) {
    const encoded = encoder.encode(character)
    if (bytes.length + encoded.length > 42) {
      words.push(word())
      bytes = []
    }
    bytes.push(...encoded)
  }
  words.push(word())
  return words.join('\r\n ')
}

/** The approved message as RFC 5322 text for the business's mail client. */
export async function emlFile(s: State, a: Actor, m: Data, from: string) {
  const app = requireApplication(s, a, m.application)
  requireMessageContact(s, a, app)
  emailAllowed(s, app)
  requireThat(!app.candidateWithdrawnAt, 'This candidate withdrew; no further messages or sequence', 409)
  requireThat(!m.cancelled, 'This message was canceled: ' + m.cancelledReason, 409)
  requireCurrentTemplateRecipient(s, m, app)
  requireCurrentCandidateUpdate(s, a, m)
  requireCurrentRejection(s, a, m, app, true)
  requireThat(await approvedNow(s, 'message', m), 'Only the exact approved text can be downloaded; request approval again after edits', 409)
  s.put('message', m.id, { ...m, downloads: [...(m.downloads ?? []), { by: a.email, at: now() }] })
  s.audit(a, 'message-downloaded', 'message:' + m.id, { note: 'Prepared for sending from your own mailbox; Lodge did not send it' })
  const body = new TextEncoder().encode(m.body.replace(/\r?\n/g, '\r\n'))
  let raw = ''
  for (const byte of body) raw += String.fromCharCode(byte)
  return ['From: ' + header(from), 'To: ' + m.to, 'Subject: ' + subjectHeader(m.subject), 'X-Unsent: 1', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', btoa(raw).match(/.{1,76}/g)!.join('\r\n'), ''].join('\r\n')
}
