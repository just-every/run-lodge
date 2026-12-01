import { canReadHandoff, inspectHandoff } from '../agents/handoff-exceptions'
import { can, canSeeDocument } from '../core/access'
import type { State } from '../core/state'
import { canonical, now, optionalText, requireThat, sha256, type Actor, type Data } from '../core/types'
import { handoffOpening } from './offer-exports'

const administrativeFields = ['department', 'manager']

function canReview(s: State, a: Actor, offer: Data) {
  return !a.agent && canReadHandoff(s, a, offer) && can(s, a, s.get('vacancy', s.get('application', offer.application).vacancy), 'export')
}

async function intactPacket(packet: Data) {
  const { id, version, status, authorizedBy, authorizedAt, contingenciesConfirmed, ...contents } = packet
  return id === version && status === 'Ready for HR' && typeof authorizedBy === 'string' &&
    Number.isFinite(Date.parse(authorizedAt)) && typeof contingenciesConfirmed === 'boolean' &&
    (!packet.offerTerms?.conditional && !packet.offerTerms?.contingencies || contingenciesConfirmed) &&
    version === await sha256(canonical(contents))
}

export async function handoffReviewIndex(s: State, a: Actor, offers: Data[]) {
  const visible = new Map(offers.filter(o => o.status === 'accepted' && canReview(s, a, o)).map(o => [o.id, o.application]))
  const packets = []
  for (const packet of s.all('handoff-packet')) {
    const application = visible.get(packet.offer)
    if (!application || application !== packet.application || !Array.isArray(packet.signature?.artifacts) || !await intactPacket(packet)) continue
    if (packet.signature.artifacts.every((artifact: Data) => {
      const doc = s.find('document', artifact?.document)
      return doc && doc.application === packet.application && doc.candidate === packet.candidate && !doc.restricted && canSeeDocument(s, a, doc)
    })) packets.push(packet)
  }
  return { offers: [...visible.keys()], packets }
}

export async function handoffReview(s: State, a: Actor, id: string) {
  const stored = s.find('offer', id)
  requireThat(stored && canReview(s, a, stored), 'HR handoff review not found', 404)
  const { evidence, blockers, offer, app, job, person } = await inspectHandoff(s, a, id, administrativeFields)
  const saved = s.find('handoff-mapping', id)?.values ?? {}
  const mappings = evidence.fields.map(field => ({ ...field, value: field.missing ? saved[field.key] ?? '' : field.value }))
  const fields = Object.fromEntries(mappings.map(field => [field.key, field.value]))
  const employee = {
    name: person.name, email: person.email ?? '', title: offer.title,
    location: offer.location ?? job.location, employmentType: offer.employmentType ?? job.employmentType,
    workMode: job.workMode,
    department: fields.department, manager: fields.manager,
    ...(Object.hasOwn(fields, 'phone') ? { phone: fields.phone } : {}),
    ...(Object.hasOwn(fields, 'location') ? { candidateLocation: fields.location } : {}),
    pay: offer.salary, startDate: offer.startDate,
  }
  if (!employee.name || !employee.email || !employee.title || !employee.location || !employee.employmentType || !employee.startDate)
    blockers.push('Complete the candidate identity, work location, employment type and start date in the source records')
  if (employee.pay?.currency !== 'USD') blockers.push('This HR packet requires approved USD pay')
  const missing = mappings.filter(field => !field.value).map(field => field.label)
  if (missing.length) blockers.push('Resolve the missing employee mappings')
  const { signature } = evidence
  const artifacts = signature.artifacts.map(({ role, document, name, sha256, intact }) =>
    ({ role, document, name, sha256, intact, mediaType: s.get('document', document).mediaType }))
  const contents = {
    format: 'lodge-hr-handoff-2', handoffKey: id,
    offer: id, application: app.id, candidate: person.id, vacancy: job.id,
    employee, opening: handoffOpening(job, offer), acceptedAt: offer.outcomeAt,
    termsVersion: evidence.termsVersion, approvedDocumentSha256: evidence.approvedDocumentSha256,
    offerTerms: { terms: offer.terms, bonus: offer.bonus ?? null, equity: offer.equity ?? null, contingencies: offer.contingencies ?? null, conditional: offer.conditional === true },
    signature: { ...signature, artifacts },
    backgroundCheck: evidence.backgroundCheck, destinationReadback: evidence.destinationReadback,
    complete: false, employeeCreated: false,
  }
  const version = await sha256(canonical(contents))
  const packet = blockers.length ? undefined : s.find('handoff-packet', version)
  return { ...contents, version, mappings, blockers, packet: packet && await intactPacket(packet) ? packet : null }
}

export async function saveHandoffMappings(s: State, a: Actor, b: Data) {
  const review = await handoffReview(s, a, b.id)
  requireThat(b.version === review.version, 'The HR handoff preview changed; review it again', 409)
  requireThat(b.mappings && typeof b.mappings === 'object' && !Array.isArray(b.mappings), 'Send the mapping values')
  const editable = new Set(review.mappings.filter(field => field.missing).map(field => field.key))
  requireThat(Object.keys(b.mappings).every(key => editable.has(key)), 'Only missing administrative mappings can be edited')
  const changes = Object.fromEntries(Object.entries(b.mappings).map(([key, value]) => [key, optionalText(value, 'Mapping value', 254)]))
  const values = { ...s.find('handoff-mapping', review.offer)?.values, ...changes }
  const mapping = s.put('handoff-mapping', review.offer, { offer: review.offer, candidate: review.candidate, application: review.application, values })
  s.audit(a, 'handoff-mappings-saved', 'offer:' + review.offer, { application: review.application })
  return mapping
}

export async function authorizeHandoff(s: State, a: Actor, b: Data) {
  const { blockers, mappings, packet, ...review } = await handoffReview(s, a, b.id)
  requireThat(!blockers.length, blockers.join('. '), 409)
  requireThat(b.version === review.version, 'The HR handoff preview changed; review it again', 409)
  const needsConfirmation = review.offerTerms.conditional || !!review.offerTerms.contingencies
  requireThat(!needsConfirmation || b.confirmContingencies === true, 'Confirm the employer has cleared the offer contingencies', 409)
  if (packet) return packet
  const record = s.put('handoff-packet', review.version, {
    ...review, status: 'Ready for HR', authorizedBy: a.email, authorizedAt: now(), contingenciesConfirmed: needsConfirmation,
  })
  s.audit(a, 'handoff-authorized', 'offer:' + review.offer, { application: review.application, version: review.version })
  return record
}
