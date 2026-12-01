import type { State } from '../core/state'
import { requireAdmin } from '../core/access'
import { email, integer, list, now, oneOf, optionalText, requireThat, text, ROLES, type Actor, type Data } from '../core/types'
import { isZone } from '../core/time'
import { suspendOwnedWork } from '../enterprise/work'

// The business's hiring settings and the people who can work in Lodge.

const MIN_RETENTION_DAYS = 30
const MAX_RETENTION_DAYS = 3650
export const retentionIsSet = (days: number) => Number.isSafeInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS
// The zero-setup `rer dev` fills the notice and the contact with rer-setup.json's localDefault, which starts with
// these words. That text only pre-fills the owner's form; it is never a setting applicants may rely on.
const LOCAL_PLACEHOLDER = /^Local development placeholder\b/
export const applicantTextIsSet = (value: unknown) => typeof value === 'string' && Boolean(value.trim()) && !LOCAL_PLACEHOLDER.test(value.trim())

export const RETENTION_REQUIRED = 'Ask the owner to set the applicant data retention period under People → Business.'

export function requireRetentionDays(s: State): number {
  const days = s.find('business', 'main')?.retentionDays
  requireThat(retentionIsSet(days), RETENTION_REQUIRED, 409)
  return days
}

export function missingApplicantSettings(business?: Data) {
  const notice = business?.notices?.at(-1)
  const missing: string[] = []
  if (!applicantTextIsSet(notice?.text)) missing.push('applicant privacy notice')
  if (!applicantTextIsSet(business?.accommodationContact)) missing.push('accommodation contact')
  if (!retentionIsSet(business?.retentionDays)) missing.push('applicant data retention period')
  return missing
}

export function requireApplicantSettings(s: State, before = 'publishing') {
  const business = s.find('business', 'main')
  const missing = missingApplicantSettings(business)
  requireThat(business && !missing.length, `Ask the owner to set the following under People → Business before ${before}: ${missing.join(', ')}.`, 409)
  return business.notices.at(-1)
}

export function business(s: State, a: Actor, b: Data) {
  requireThat(a.owner, 'Only the owner can change business settings', 403)
  const current = s.find('business', 'main')
  const notice = optionalText(b.privacyNotice, 'Applicant privacy notice', 20000)
  const contact = optionalText(b.accommodationContact, 'Accommodation contact', 300)
  const days = b.retentionDays == null || b.retentionDays === '' ? null : integer(b.retentionDays, 'Applicant data retention period in days', MIN_RETENTION_DAYS, MAX_RETENTION_DAYS)
  const notices: Data[] = [...(current?.notices ?? [])]
  requireThat(notice || !notices.at(-1)?.text?.trim(), 'Applicant privacy notice is required')
  requireThat(contact || !current?.accommodationContact?.trim(), 'Accommodation contact is required')
  requireThat(days !== null || !retentionIsSet(current?.retentionDays), 'Applicant data retention period is required')
  // Each wording change is a new notice version; submissions record the version they saw.
  if (notice && notices.at(-1)?.text !== notice) notices.push({ version: notices.length + 1, text: notice, at: now() })
  const record = s.put('business', 'main', {
    name: text(b.name, 'Business name', 120),
    accommodationContact: contact,
    retentionDays: days,
    jurisdiction: optionalText(b.jurisdiction, 'Jurisdiction note', 500),
    // Every time Lodge shows or writes (interviews, history, receipts) reads in this zone, wherever it is opened.
    timeZone: zone(b.timeZone),
    // When a scorecard falls due after its interview ends; the interviewer activity report measures against it.
    scorecardDueHours: integer(b.scorecardDueHours ?? current?.scorecardDueHours ?? 24, 'Scorecard due (hours after the interview)', 1, 336),
    notices,
    ...(current?.payRules ? { payRules: current.payRules } : {}),
  })
  // The owner always appears as a member so they can be chosen as manager, approver or interviewer.
  s.put('member', a.email, { email: a.email, name: a.name, roles: [...ROLES], active: true, owner: true })
  s.audit(a, current ? 'business-updated' : 'business-created', 'business:main')
  return record
}

function zone(value: unknown) {
  requireThat(isZone(value), 'Choose the time zone your business works in')
  return value
}

export function member(s: State, a: Actor, b: Data) {
  requireAdmin(a)
  requireThat(s.find('business', 'main'), 'Save the business settings first', 409)
  const address = email(b.email, 'Member email')
  const existing = s.find('member', address)
  requireThat(!existing?.owner, 'The owner keeps every role', 409)
  requireThat(!existing?.roles?.includes('agency'), 'Manage this identity through Agency collaboration', 409)
  const agent = b.agent === true
  const actsFor = agent ? email(b.actsFor, 'The person this agent works for') : null
  if (actsFor) { const principal = s.find('member', actsFor); requireThat(principal?.active && !principal.agent && !principal.roles?.includes('agency') && actsFor !== address, 'An agent acts for an active person') }
  // A Business agent binds to this explicit native agent member and the current
  // sponsor's immutable operator id. Address reuse never transfers the binding.
  const businessAgentId = agent && b.businessAgentId !== undefined ? text(b.businessAgentId, 'Business agent id', 200) : existing?.businessAgentId ?? null
  if (businessAgentId) {
    requireThat(agent && a.owner && typeof b.sponsorNativeId === 'string', 'Only the owner binds an agent to a native person', 403)
    requireThat(!existing?.businessAgentId || existing.businessAgentId === businessAgentId, 'Create a new native agent for a different Business identity', 409)
    requireThat(!s.scan('member').some(m => m.email !== address && m.businessAgentId === businessAgentId), 'Business agent already bound', 409)
  }
  // An agent's roles come from the person it acts for; it never holds roles of its own.
  const roles = agent ? [] : list(b.roles, 'Roles', ROLES.length, r => oneOf(r, ROLES, 'Role'))
  requireThat(roles.length > 0 || agent || b.active === false, 'Choose at least one role')
  // An agent reads its person's private notes and unreleased scorecards, so only the owner adds or changes one,
  // and an agent gets its own address: a person who is already a member never becomes one.
  requireThat(a.owner || (!agent && !existing?.agent), 'Only the owner can add or change an agent', 403)
  requireThat(!agent || !existing || existing.agent, 'An agent needs its own email address, not a person’s', 409)
  // Only the owner can create or change another admin.
  requireThat(a.owner || (!roles.includes('admin') && !existing?.roles?.includes('admin')), 'Only the owner can manage hiring admins', 403)
  // Only the owner grants the "see private" permission (confidential jobs, private candidates).
  const seePrivate = !agent && (a.owner ? b.seePrivate === true : existing?.seePrivate === true)
  const record = s.put('member', address, { ...existing, email: address, name: text(b.name, 'Member name', 120), roles: [...new Set(roles)], active: b.active !== false, owner: false, agent, actsFor, seePrivate, reportsTo: existing?.reportsTo ?? null })
  if (businessAgentId) s.put('member', address, { ...record, businessAgentId, sponsorNativeId: b.sponsorNativeId })
  if (existing?.active && !record.active) suspendOwnedWork(s, a, address)
  s.audit(a, existing ? 'member-updated' : 'member-added', 'member:' + address, { roles: record.roles, active: record.active, agent, actsFor, seePrivate })
  return record
}
