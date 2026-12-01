import { blindFor } from '../core/blind'
import { can, canSeeApplication, canSeeContact, cleared, isAgency, isComplianceOnly, isEmployeeOnly, managesVacancy } from '../core/access'
import type { State } from '../core/state'
import { Fault, now, optionalText, requireThat, sha256, text, type Actor, type Data } from '../core/types'
import { candidate, candidateFields, duplicateReasons, sourcesVacancy, startApplication } from './candidates'
import { ensureSource, initialCredit } from './sources'

const SOURCE = 'Sourced: extension'

export function canCaptureProspect(s: State, a: Actor, vacancy: Data) {
  return !a.agent && !isAgency(a) && !isComplianceOnly(a) && !isEmployeeOnly(a) && !vacancy.imported && vacancy.status === 'open' &&
    (sourcesVacancy(a, vacancy) || (managesVacancy(a, vacancy) && can(s, a, vacancy, 'contact')))
}

function pageUrl(value: unknown) {
  const input = text(value, 'Page URL', 2000)
  let url: URL
  try { url = new URL(input) } catch { throw new Fault(400, 'Enter a valid web page URL') }
  requireThat(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password, 'Enter a web page URL without sign-in details')
  return url.href
}

async function review(s: State, a: Actor, b: Data) {
  const vacancy = s.find('vacancy', b.vacancy)
  requireThat(vacancy && canCaptureProspect(s, a, vacancy), 'This job is unavailable for prospect capture', 403)
  if (a.grants?.departments.length) s.scan('department')
  const fields = candidateFields(b)
  const capture = { pageUrl: pageUrl(b.pageUrl), selectedText: optionalText(b.selectedText, 'Selected text', 4000) }
  const consentNote = text(b.consentNote, 'Basis for keeping their details', 1000)

  // Fence both existing matches and newly inserted candidates, applications and capture records.
  const byCandidate = new Map<string, Data[]>()
  for (const app of s.scan('application')) {
    const apps = byCandidate.get(app.candidate)
    if (apps) apps.push(app)
    else byCandidate.set(app.candidate, [app])
  }
  const captures = new Map(s.scan('prospect-capture').map(row => [row.application, row]))
  const matches = s.scan('candidate').flatMap(c => {
    if (c.deleted || c.mergedInto) return []
    const apps = byCandidate.get(c.id) ?? []
    const candidateReasons = duplicateReasons(fields, c)
    const pageMatches = apps.filter(app => captures.get(app.id)?.pageUrl === capture.pageUrl)
    if (!candidateReasons.length && !pageMatches.length) return []
    const onJob = apps.find(app => app.vacancy === vacancy.id && app.status === 'active') ??
      apps.find(app => app.vacancy === vacancy.id && app.status !== 'spam')
    if (onJob && blindFor(s, a, onJob)) return []
    const contact = canSeeContact(s, a, c)
    // A sourcer has the same name-only view of this job as in the sourcing pipeline.
    const sourcesHere = onJob && sourcesVacancy(a, vacancy) && cleared(a, c, 'private')
    if (!contact && !sourcesHere) return []
    const showsProfile = (app: Data) => {
      if (blindFor(s, a, app)) return false
      if (app === onJob && sourcesHere && captures.get(app.id)?.by === a.email) return true
      const job = s.find('vacancy', app.vacancy)
      return !!job && managesVacancy(a, job) && can(s, a, job, 'contact') && canSeeApplication(s, a, app)
    }
    const reasons = contact ? candidateReasons : candidateReasons.filter(reason => reason === 'same name')
    if (pageMatches.some(showsProfile)) reasons.unshift('same page URL')
    if (!reasons.length) return []
    return [{
      id: c.id, name: c.name, reasons, onJob: !!onJob,
      application: onJob && canSeeApplication(s, a, onJob) && !blindFor(s, a, onJob) ? onJob.id : null,
      candidate: contact && !onJob ? c.id : null,
    }]
  })
  const canCreate = matches.every(m => m.reasons.length === 1 && ['same name', 'same page URL'].includes(m.reasons[0]))
  const stamp = await sha256(JSON.stringify([a.session, a.memberships, s.revisionOf('vacancy', vacancy.id), fields, capture, consentNote, matches]))
  return { vacancy, fields, capture, consentNote, matches, stamp, canCreate }
}

export async function previewProspect(s: State, a: Actor, b: Data) {
  const result = await review(s, a, b)
  return { stamp: result.stamp, canCreate: result.canCreate, matches: result.matches.map(({ id, ...match }) => match) }
}

export async function saveProspect(s: State, a: Actor, b: Data) {
  const result = await review(s, a, b)
  requireThat(b.stamp === result.stamp, 'The prospect or matches changed. Check for matches again.', 409)
  const { vacancy, fields, capture, consentNote } = result
  s.scan('source')
  ensureSource(s, SOURCE, 'sourced')

  let application: Data
  if (b.candidate) {
    const match = result.matches.find(m => m.candidate === b.candidate)
    requireThat(match, 'Choose an available match', 409)
    const person = s.get('candidate', match.candidate)
    application = startApplication(s, a, person, vacancy, SOURCE, { credit: initialCredit(s, a, vacancy, {}) })
  } else {
    requireThat(result.canCreate, 'Choose the existing match for this prospect', 409)
    application = (await candidate(s, a, { ...fields, vacancy: vacancy.id, source: SOURCE, consentBasis: 'manual', consentNote })).application!
  }
  s.put('prospect-capture', application.id, { ...capture, application: application.id, consentNote, by: a.email, at: now() })
  s.audit(a, 'prospect-captured', 'application:' + application.id, { source: SOURCE })
  return { vacancy: vacancy.id, application: canSeeApplication(s, a, application) ? application.id : null }
}
