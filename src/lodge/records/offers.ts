import type { State } from '../core/state'
import { requireApplication, requireCan, requireManages, requireMember } from '../core/access'
import { currency, date, money, now, oneOf, optionalText, requireThat, text, uid, type Actor, type Data } from '../core/types'
import { approvedNow, requestApproval, terms, versionOf } from './approvals'
import { storeDocument } from './documents'
import { cancelTasks } from './tasks'
import { templateVersion } from './offer-templates'
import { renderOfferDocument } from '../views/offer-document'
import { fill, namedOpening } from './openings'
import { notifyOffer } from '../notify/emit'

// Flow 11: an offer record, its approval packet, the approval bound to the
// exact terms, and the recorded outcome. Accepting records the hire and opens
// an HR handoff export. An offer record is not executed employment paperwork.

export async function offer(s: State, a: Actor, b: Data) {
  const app = requireApplication(s, a, b.application)
  const vacancy = s.get('vacancy', app.vacancy)
  requireManages(a, vacancy)
  requireCan(s, a, vacancy, 'offers')
  requireThat(app.status === 'active', 'This application is closed', 409)
  const current = b.id ? s.get('offer', b.id) : null
  if (current) requireThat(current.application === app.id && current.status === 'draft', 'Only a draft offer can change', 409)
  const fields: Data = {
    application: app.id, title: text(b.title ?? vacancy.title, 'Job title', 160),
    salary: { currency: currency(b.salary?.currency), amount: money(b.salary?.amount, 'Salary'), period: oneOf(b.salary?.period, ['year', 'month', 'hour'] as const, 'Pay period') },
    startDate: date(b.startDate, 'Start date'), terms: optionalText(b.terms, 'Other terms', 8000),
    // REQ-001: the opening this offer fills once accepted; part of the approved terms.
    opening: namedOpening(vacancy, b.opening),
    // HIRE-007: an offer conditional on a background check; part of the approved terms.
    ...(b.conditional === true ? { conditional: true } : {}),
  }
  const reference = b.offerTemplate ?? current?.document?.template ?? vacancy.offerTemplate
  if (reference) {
    const snapshot = templateVersion(s, reference)
    fields.location = text(b.location ?? current?.location ?? vacancy.location, 'Offer location', 160)
    fields.employmentType = text(b.employmentType ?? current?.employmentType ?? vacancy.employmentType, 'Offer employment type', 80)
    fields.bonus = money(b.bonus ?? current?.bonus ?? 0, 'Bonus')
    fields.equity = optionalText(b.equity ?? current?.equity, 'Equity', 2000)
    fields.contingencies = optionalText(b.contingencies ?? current?.contingencies ?? snapshot.contingencies, 'Employer-reviewed contingencies', 8000)
    requireThat(fields.salary.currency === 'USD', 'Offer documents require USD pay')
    fields.document = await renderOfferDocument(s, app, fields, snapshot)
  }
  if (current) {
    const { conditional, ...kept } = current
    const record = s.put('offer', current.id, { ...kept, ...fields, editedAt: now() })
    s.audit(a, 'offer-edited', 'offer:' + current.id)
    return record
  }
  // scan() fences the whole offer set, so two drafts racing for one application cannot both commit.
  requireThat(!s.scan('offer').some(o => o.application === app.id && o.status === 'draft'), 'This application already has a draft offer', 409)
  const record = s.put('offer', uid(), { ...fields, status: 'draft', createdBy: a.email, createdAt: now() })
  s.audit(a, 'offer-drafted', 'offer:' + record.id)
  return record
}

/** Prepare a separate offer with a new date; the signed original stays in effect while this one is a draft. */
export async function reviseOfferStartDate(s: State, a: Actor, b: Data) {
  const previous = s.get('offer', b.id)
  const app = requireApplication(s, a, previous.application)
  const vacancy = s.get('vacancy', app.vacancy)
  requireManages(a, vacancy)
  requireCan(s, a, vacancy, 'offers')
  requireThat(!a.agent, 'A person must prepare a replacement offer', 403)
  requireThat(app.status === 'hired' && previous.status === 'accepted' && previous.signature?.kind === 'native', 'Choose the current offer signed in Lodge', 409)
  const envelope = s.get('esign-envelope', previous.signature.envelope, 'signing request')
  requireThat(envelope.offer === previous.id && envelope.status === 'completed', 'The current offer needs a completed native signature', 409)
  const startDate = date(b.startDate, 'Start date')
  requireThat(new Date(startDate).toISOString().slice(0, 10) === startDate, 'Choose a valid start date')
  requireThat(startDate !== previous.startDate, 'Choose a different start date')
  requireThat(!s.scan('offer').some(o => o.application === app.id && o.status === 'draft'), 'This application already has a draft offer', 409)

  const snapshot = templateVersion(s, previous.document.template)
  const fields = { ...terms(s, 'offer', previous), startDate, replaces: previous.id }
  const document = await renderOfferDocument(s, app, fields, snapshot, previous)
  // Keep a countersignature required even if the first sender added it to an optional template.
  if (envelope.countersign.required) document.signing = { native: true, countersign: true, signer: envelope.countersign.signer }
  const record = s.put('offer', uid(), { ...fields, document, status: 'draft', createdBy: a.email, createdAt: now() })
  s.audit(a, 'offer-start-date-revised', 'offer:' + record.id, { previous: previous.id, from: previous.startDate, to: startDate })
  return record
}

function currentSignedOffer(s: State, offer: Data, app: Data) {
  const previous = s.find('offer', offer.replaces)
  return previous && previous.application === app.id && previous.status === 'accepted' && previous.signature?.kind === 'native' ? previous : undefined
}

export function signableOffer(s: State, offer: Data, app: Data) {
  return offer.status === 'draft' && (offer.replaces
    ? app.status === 'hired' && !!currentSignedOffer(s, offer, app)
    : app.status === 'active')
}

/** Publish the completed replacement in one save with its artifacts, leaving the original hire intact. */
export function acceptReplacement(s: State, a: Actor | null, offer: Data, app: Data, signature: Data) {
  const previous = currentSignedOffer(s, offer, app)
  requireThat(previous && offer.status === 'draft' && app.status === 'hired', 'The offer this replaces is no longer current', 409)
  s.put('offer', previous.id, { ...previous, status: 'superseded', supersededBy: offer.id })
  const record = s.put('offer', offer.id, {
    ...offer, status: 'accepted', signature, outcomeReason: 'Re-signed in Lodge after a start-date change',
    outcomeBy: a?.email ?? 'candidate (native e-signature)', outcomeAt: signature.completedAt,
    originalAcceptedAt: previous.originalAcceptedAt ?? previous.outcomeAt,
  })
  notifyOffer(s, record, a?.email ?? null, 're-signed')
  s.audit(a, 'offer-replaced', 'offer:' + record.id, { previous: previous.id, sha256: signature.sha256 })
  return record
}

/** Out-of-range pay is not refused, but the approver sees it plainly in the packet. */
export function rangeCheck(vacancy: Data, o: Data) {
  const c = vacancy.compensation
  if (!c) return 'The vacancy has no approved range'
  if (c.currency !== o.salary.currency || c.period !== o.salary.period) return `The approved range is in ${c.currency} per ${c.period}`
  if (o.salary.amount < c.min || o.salary.amount > c.max) return 'Outside the approved range'
  return null
}

export async function requestOfferApproval(s: State, a: Actor, b: Data) {
  const o = s.get('offer', b.id)
  const app = requireApplication(s, a, o.application)
  requireManages(a, s.get('vacancy', app.vacancy))
  requireCan(s, a, s.get('vacancy', app.vacancy), 'offers')
  requireThat(o.status === 'draft', 'This offer is closed', 409)
  if (o.replaces) requireThat(signableOffer(s, o, app), 'The offer this replaces is no longer current', 409)
  let approver = b.approver
  if (o.document) {
    const expected = rangeCheck(s.get('vacancy', app.vacancy), o) ? o.document.exceptionApprover : o.document.normalApprover
    requireMember(s, expected, 'approver')
    requireThat(!approver || approver === expected, 'This offer must go to its configured ' + (rangeCheck(s.get('vacancy', app.vacancy), o) ? 'compensation exception approver' : 'normal approver'), 409)
    const alternatives = s.scan('member').filter(m => m.active && !m.agent && (m.owner || m.roles.includes('approver')) && m.email !== o.createdBy)
    requireThat(expected !== o.createdBy || !alternatives.length, 'Configure an independent approver for this template before requesting approval', 409)
    approver = expected
  }
  return requestApproval(s, a, 'offer', o, approver)
}

export async function outcome(s: State, a: Actor, b: Data) {
  const o = s.get('offer', b.id)
  const app = requireApplication(s, a, o.application)
  const vacancy = s.get('vacancy', app.vacancy)
  requireManages(a, vacancy)
  requireCan(s, a, vacancy, 'offers')
  requireThat(o.status === 'draft', 'This offer already has an outcome', 409)
  const result = oneOf(b.outcome, ['accepted', 'declined', 'withdrawn'] as const, 'Outcome')
  requireThat(!o.replaces || result === 'withdrawn', 'A replacement offer must be signed in Lodge', 409)
  // A closed application keeps its close; only withdrawing its leftover draft is still allowed.
  if (result !== 'withdrawn') requireThat(app.status === 'active', 'This application is closed', 409)
  const reason = text(b.reason, 'Reason or note', 2000)
  // Making or accepting an offer needs the approval to match these exact terms now.
  if (result !== 'withdrawn') requireThat(await approvedNow(s, 'offer', o), 'The offer needs a current approval of these exact terms', 409)
  if (result === 'accepted') return accept(s, a, o, app, vacancy, reason)
  const record = s.put('offer', o.id, { ...o, status: result, outcomeReason: reason, outcomeBy: a.email, outcomeAt: now() })
  s.audit(a, 'offer-' + result, 'offer:' + o.id, { reason })
  notifyOffer(s, record, a.email, result)
  return record
}

/** Acceptance records the hire: the application closes as hired, the named opening fills and its tasks are canceled. */
export function accept(s: State, a: Actor | null, o: Data, app: Data, vacancy: Data, reason: string, extra: Data = {}) {
  const filled = fill(vacancy, o, app.id)
  const record = s.put('offer', o.id, { ...o, status: 'accepted', outcomeReason: reason, outcomeBy: a?.email ?? 'candidate (native e-signature)', outcomeAt: now(), ...extra })
  s.put('application', app.id, { ...app, status: 'hired', closedAt: now() })
  s.put('vacancy', vacancy.id, { ...filled, hires: (vacancy.hires ?? 0) + 1 })
  s.put('stage-event', uid(), { application: app.id, from: app.stage, to: 'hired', reason: 'Offer accepted: ' + reason, actor: a?.email ?? 'candidate (native e-signature)', at: now() })
  cancelTasks(s, app.id, 'Application hired')
  notifyOffer(s, record, a?.email ?? null, 'accepted')
  s.audit(a, 'offer-accepted', 'offer:' + o.id, { reason, ...(extra.signature ? { signature: extra.signature.kind, sha256: extra.signature.sha256 } : {}) })
  return record
}

export const OUTSIDE_LABEL = 'accepted, signed outside Lodge (not provider-verified)'
export const SIGNING_METHODS = ['hris', 'paper', 'other-tool'] as const

/**
 * OFFER-006: someone who runs the job uploads the original signed outside Lodge and attests it is the signed
 * version of the approved offer, naming the method and any differences. The bytes and their SHA-256 are bound to
 * the approved terms' version; the offer reads "accepted, signed outside Lodge (not provider-verified)" and the
 * hire is recorded, as an accepted outcome is. Only an offer whose exact terms are approved now can be signed.
 */
export async function signedOutside(s: State, a: Actor, b: Data) {
  const o = s.get('offer', b.id)
  const app = requireApplication(s, a, o.application)
  const vacancy = s.get('vacancy', app.vacancy)
  requireManages(a, vacancy)
  requireCan(s, a, vacancy, 'offers')
  requireThat(o.status === 'draft', 'This offer already has an outcome', 409)
  requireThat(!o.replaces, 'A replacement offer must be signed in Lodge', 409)
  requireThat(app.status === 'active', 'This application is closed', 409)
  requireThat(await approvedNow(s, 'offer', o), 'Only an offer whose exact terms are approved now can be recorded as signed', 409)
  requireThat(b.attest === true, 'Attest that the file is the signed version of the approved offer')
  const method = oneOf(b.method, SIGNING_METHODS, 'How it was signed')
  const differences = optionalText(b.differences, 'Differences from the approved offer', 2000)
  const doc = await storeDocument(s, { candidate: app.candidate, application: app.id, name: b.name, mediaType: b.mediaType, base64: b.base64, kind: 'offer', source: 'signed original uploaded by ' + a.email })
  const signature = { kind: 'outside', label: OUTSIDE_LABEL, method, differences, document: doc.id, sha256: doc.sha256, termsVersion: await versionOf(s, 'offer', o), attestedBy: a.email, attestedAt: now(), providerVerified: false }
  s.audit(a, 'document-added', 'document:' + doc.id, { kind: doc.kind, restricted: doc.restricted })
  return accept(s, a, o, app, vacancy, `signed outside Lodge (${method})${differences ? '; differences: ' + differences : ''}`, { signature })
}
