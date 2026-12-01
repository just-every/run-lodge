import { hasTranscriptConsent, requireApplication, transcriptPermissions } from '../core/access'
import type { State } from '../core/state'
import { now, oneOf, requireThat, text, type Actor, type Data } from '../core/types'

function context(s: State, a: Actor, id: unknown) {
  const interview = s.get('interview', id)
  const app = requireApplication(s, a, interview.application)
  return { interview, app, rights: transcriptPermissions(s, a, app, interview), record: s.find('interview-transcript', interview.id) }
}

export function recordTranscriptConsent(s: State, a: Actor, b: Data) {
  const { interview, app, rights, record } = context(s, a, b.interview)
  const participant = oneOf(b.participant, ['self', 'candidate'] as const, 'Participant')
  requireThat(participant === 'self' ? rights.panel : rights.candidate, 'You cannot record this participant’s consent', 403)
  const decision = oneOf(b.decision, ['agreed', 'declined'] as const, 'Consent decision')
  const previous = participant === 'candidate' ? record?.candidate : record?.panel?.[a.email]
  const version = previous ? previous.version ?? 1 : 0
  requireThat(b.version === version, 'This consent decision changed. Refresh the review before saving', 409)
  const entry = { decision, by: a.email, at: now(), version: version + 1 }
  const policyConfirmed = b.policyConfirmed === true
  if (participant === 'candidate' && decision === 'agreed') requireThat(policyConfirmed, 'Confirm that employer policy permits recording this interview')
  const consent = participant === 'candidate'
    ? { candidate: { ...entry, policyConfirmed: decision === 'agreed' && policyConfirmed } }
    : { panel: { ...record?.panel, [a.email]: entry } }
  s.put('interview-transcript', interview.id, { ...record, ...consent, application: app.id, interview: interview.id })
  s.audit(a, 'transcript-consent-recorded', 'application:' + app.id, { interview: interview.id, participant, decision })
  return { interview: interview.id, decision }
}

/** One timed passage per line. The stored passage is the exact text offered for citation. */
function passages(value: unknown) {
  const lines = text(value, 'Transcript', 160_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  requireThat(lines.length <= 3000, 'A transcript may have at most 3,000 passages')
  let previous = -1
  return lines.map((line, index) => {
    const match = /^((?:(\d{2}):)?([0-5]\d):([0-5]\d))\s+(.+)$/.exec(line)
    requireThat(match, `Passage ${index + 1} must start with MM:SS or HH:MM:SS followed by text`)
    const [, timestamp, hour, minute, second, passage] = match
    const offset = Number(hour ?? 0) * 3600 + Number(minute) * 60 + Number(second)
    requireThat(offset >= previous, 'Transcript timestamps must be in order')
    previous = offset
    return { timestamp, text: passage }
  })
}

export function saveTranscript(s: State, a: Actor, b: Data) {
  const { interview, app, rights, record } = context(s, a, b.interview)
  requireThat(rights.panel, 'Only this interview’s panel can edit its transcript', 403)
  requireThat(rights.editable, 'This application or vacancy is closed', 409)
  requireThat(hasTranscriptConsent(interview, record), 'Every participant must consent before you can enter a transcript', 409)
  const current = record?.transcript?.version ?? 0
  requireThat(b.version === current, 'The transcript changed. Reopen the kit before saving', 409)
  const transcript = { version: current + 1, passages: passages(b.text), by: a.email, at: now() }
  s.put('interview-transcript', interview.id, { ...record, transcript })
  s.audit(a, current ? 'transcript-corrected' : 'transcript-pasted', 'application:' + app.id, { interview: interview.id, version: transcript.version })
  return { interview: interview.id, version: transcript.version }
}
