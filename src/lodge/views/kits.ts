import { hasTranscriptConsent, transcriptPermissions } from '../core/access'
import type { State } from '../core/state'
import { Fault, type Actor, type Data } from '../core/types'
import type { Workspace } from './workspace'

/**
 * One interview's kit as the reader may see it: purpose, the rubric criteria it
 * assesses, its questions and guidance, the candidate's resume, the feedback
 * already released and the reader's own scorecard for it. Built from the
 * workspace projection, so only the panel and the job's managers reach it.
 */
export function kitView(s: State, a: Actor, w: Workspace, id: string, withReview: boolean) {
  const iv = w.interviews.find(i => i.id === id)
  const app = iv && w.applications.find(x => x.id === iv.application)
  const me = w.actor.actsFor ?? w.actor.email
  if (!iv || !app || iv.status === 'cancelled' || !(iv.participants.includes(me) || app.manages)) throw new Fault(404, 'Interview not found')
  const vacancy = w.vacancies.find(v => v.id === app.vacancy)!
  const item = vacancy.plan.find((p: Data) => p.id === iv.planItem) ?? { criteria: [], questions: [] }
  const rubric = vacancy.rubrics.find((r: Data) => r.version === app.rubricVersion)
  return {
    interview: { id: iv.id, title: iv.title, status: iv.status, start: iv.start ?? null, durationMinutes: iv.durationMinutes, location: iv.location, participants: iv.participants },
    application: app.id, candidate: { id: app.candidate, name: app.candidateName }, vacancy: { id: vacancy.id, title: vacancy.title },
    purpose: item.purpose ?? '', questions: item.questions ?? [], rubricVersion: rubric?.version ?? null,
    focus: (rubric?.criteria ?? []).filter((c: Data) => !item.criteria.length || item.criteria.includes(c.id)),
    resume: w.documents.filter(d => !d.restricted && (d.application === app.id || (d.candidate === app.candidate && !d.application))).map(d => ({ id: d.id, name: d.name, kind: d.kind })),
    feedback: app.scorecardSummary.released ? app.scorecardSummary : null,
    scorecard: w.scorecards.find(c => c.interview === iv.id && c.author === me && !c.supersededBy) ?? null,
    ...(withReview ? {
      notes: w.notes.filter(n => n.interview === iv.id).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
      canWriteNotes: !a.agent && !app.imported,
      transcriptReview: reviewView(s, a, app.id, iv.id),
    } : {}),
  }
}

function reviewView(s: State, a: Actor, application: string, id: string) {
  const iv = s.get('interview', id)
  const rights = transcriptPermissions(s, a, s.get('application', application), iv)
  if (!rights.panel && !rights.candidate) return null
  const record = s.find('interview-transcript', id)
  const consented = hasTranscriptConsent(iv, record)
  return {
    ...rights, consented,
    candidateDecision: record?.candidate?.decision ?? null,
    candidateVersion: record?.candidate ? record.candidate.version ?? 1 : 0,
    panelDecisions: iv.participants.map((email: string) => {
      const entry = record?.panel?.[email]
      return { email, decision: entry?.decision ?? null, version: entry ? entry.version ?? 1 : 0 }
    }),
    transcript: rights.panel && consented ? record?.transcript ?? null : null,
  }
}
