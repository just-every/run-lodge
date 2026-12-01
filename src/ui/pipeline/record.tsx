import { FeedbackCaseProposal } from '../coordination-cases'
import { nextReviewStage } from '../../lodge/core/blind'
import { useState, type FormEvent } from 'react'
import type { PageProps } from '../app'
import { since, when } from '../format'
import { importSourceName, person, sentence } from '../names'
import { Field, Form, memberOptions, Status, type D } from '../shared'
import { Exception } from './exception'
import { Answers } from '../questions'
import { lastMove, openProposals, proposalApplication, stageName } from './facts'
import { CloseForm, RejectionEmails } from '../rejections'
import { SourceCredit } from '../sources'
import { FairChanceSteps } from '../fair-chance'
import { ApplicationFields } from '../fields'

const OUTCOMES: D = { disqualified: 'disqualified', 'open-in-source': 'still open in the source', unknown: 'source status unknown' }

/** Advance to the next stage with the reason the history keeps, or close with a DISP-001 reason; any other move sits behind it. */
function Decide({ app, v, w, mutate }: { app: D; v?: D; w: D; mutate: PageProps['mutate'] }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const next = v ? nextReviewStage(v, app) : undefined
  const jobs = w.vacancies.filter((j: D) => j.manages && j.status === 'open' && j.id !== app.vacancy)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget, to = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value
    setBusy(true); setError('')
    try { await mutate('move', { application: app.id, to, reason: (form.elements.namedItem('reason') as HTMLInputElement).value }); form.reset() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <section className="decide">
    <h3>Decide</h3>
    <form className="bare" onSubmit={submit}>
      <label>Reason (kept in the history)<input name="reason" required /></label>
      <div className="form-end">{next && <button className="primary" name="to" value={next.id} disabled={busy}>Advance to {next.name}</button>}{error && <p role="alert">{error}</p>}</div>
    </form>
    <CloseForm app={app} w={w} mutate={mutate} />
    <details><summary>Other moves</summary>
      <Form label="Move" compact reset onSubmit={x => mutate('move', { application: app.id, to: x.to, reason: x.reason })}>
        <Field label="Move to" name="to" options={(v?.stages ?? []).filter((s: D) => s.id !== app.stage).map((s: D) => ({ value: s.id, label: s.name }))} />
        <Field label="Reason (kept in the history)" name="reason" />
      </Form>
      <Form label="Mark as spam" compact reset onSubmit={x => mutate('mark-spam', { application: app.id, reason: x.reason })}>
        <Field label="Why this is spam (no rejection is sent)" name="reason" />
      </Form>
      {jobs.length > 0 && <Form label="Transfer" compact reset onSubmit={x => mutate('transfer', { application: app.id, vacancy: x.vacancy, reason: x.reason })}>
        <Field label="Transfer to another job" name="vacancy" options={jobs.map((j: D) => ({ value: j.id, label: j.title }))} />
        <Field label="Reason (optional)" name="reason" required={false} />
      </Form>}
    </details>
  </section>
}

export function RecordOverview({ app, v, c, w, mutate, reload }: { app: D; v?: D; c: D } & Pick<PageProps, 'w' | 'mutate' | 'reload'>) {
  const imported = w.importedHistory
  const ratings = imported.ratings.filter((n: D) => n.application === app.id && n.imported?.source !== 'greenhouse')
  const waiting = openProposals(w).filter((p: D) => proposalApplication(p) === app.id)
  const active = app.status === 'active'
  return <>
    {waiting.some((p: D) => p.workflow !== 'feedback-coordination') && <Exception proposals={waiting.filter((p: D) => p.workflow !== 'feedback-coordination')} app={app} v={v} w={w} mutate={mutate} />}
    {waiting.filter((p: D) => p.workflow === 'feedback-coordination').map((p: D) => <FeedbackCaseProposal key={p.id} p={p} w={w} mutate={mutate} />)}
    <p className="record-status"><Status tone={active ? 'good' : 'neutral'}>{active ? stageName(v, app.stage) : stageName(v, app.status)}</Status>{active && <span className="muted">for {since(lastMove(app))} · received {when(app.submittedAt) || app.submittedAt}</span>}</p>
    <p className="meta">{[c.email, c.phone, c.location].filter(Boolean).join(' · ') || 'Contact details are visible to the hiring team only.'}</p>
    {c.headline && <p>{c.headline}</p>}
    <SourceCredit app={app} w={w} mutate={mutate} />
    {app.prospectCapture && <details><summary>Browser capture</summary>
      <p><a href={app.prospectCapture.pageUrl} target="_blank" rel="noreferrer">{app.prospectCapture.pageUrl}</a></p>
      {/(^|\.)linkedin\.com$/.test(new URL(app.prospectCapture.pageUrl).hostname) && <p className="meta">Not synchronized with LinkedIn</p>}
      {app.prospectCapture.selectedText && <p className="pre">{app.prospectCapture.selectedText}</p>}
      <p>Basis for keeping their details: {app.prospectCapture.consentNote}</p>
    </details>}
    <Answers app={app} />
    {!app.imported && app.status !== 'imported' && app.manages && (w.actor.owner || w.actor.roles.includes('admin')) && <p><a href={`/candidate/employer/${app.id}`}>Publish candidate progress and request information</a></p>}
    <ApplicationFields app={app} v={v} c={c} mutate={mutate} />
    {app.coverNote && <details><summary>Cover note</summary><p className="pre">{app.coverNote}</p></details>}
    {app.imported && <p className="hint">Imported from {importSourceName(app.imported.source)}{app.imported.mappingVersion === 'greenhouse-harvest-v3-1' ? ` at “${app.sourceStage}” with status ${app.sourceStatus?.replace(/_/g, ' ') || (app.outcome === 'open-in-source' ? 'open' : app.outcome)}` : `${app.sourceStage ? `: source stage “${app.sourceStage}”, ` : ': '}${OUTCOMES[app.outcome] ?? app.outcome}`}{app.disqualificationReason ? ` (${app.disqualificationReason})` : ''}.</p>}
    {app.manages && active && <Decide app={app} v={v} w={w} mutate={mutate} />}
    {app.manages && ['rejected', 'withdrawn'].includes(app.status) && <Form label="Reopen" compact reset onSubmit={x => mutate('reopen', { application: app.id, to: x.to, reason: x.reason })}>
      <Field label="Reopen into" name="to" options={(v?.stages ?? []).map((s: D) => ({ value: s.id, label: s.name }))} />
      <Field label="Reason (kept in the history)" name="reason" />
    </Form>}
    {app.manages && app.likelySpam && <section className="decide"><h3>Likely spam</h3><p>{app.likelySpam.reasons.join('; ')}. It stays in the pipeline until a person decides.</p>
      <Form label="Keep: not spam" compact reset onSubmit={x => mutate('clear-spam-flag', { application: app.id, reason: x.reason })}><Field label="Reason" name="reason" /></Form></section>}
    {app.manages && app.status === 'spam' && <Form label="Not spam: restore" compact reset onSubmit={x => mutate('unmark-spam', { application: app.id, reason: x.reason })}>
      <Field label={`Marked as spam: ${app.spam.reason}. Reason to restore it`} name="reason" />
    </Form>}
    <RejectionEmails app={app} w={w} mutate={mutate} reload={reload} />
    <FairChanceSteps app={app} w={w} mutate={mutate} />
    <h3>History</h3>
    <ol className="history">{app.history.map((e: D) => <li key={e.id}><strong>{e.reopened ? 'Reopened into ' : ''}{stageName(v, e.to)}</strong><span>{when(e.at)} · {person(w, e.actor)}</span><span>{[e.reason, e.note].filter(Boolean).join(' · ')}</span></li>)}</ol>
    {app.earlier?.map((x: D) => <details key={x.application}><summary>Earlier on {x.title}</summary><ol className="history">{x.history.map((e: D) => <li key={e.id}><strong>{stageName(w.vacancies.find((j: D) => j.id === x.vacancy), e.to)}</strong><span>{when(e.at)} · {person(w, e.actor)}</span><span>{e.reason}</span></li>)}</ol></details>)}
    {app.manages && active && <Form label="Save reviewers" compact onSubmit={x => mutate('assign-reviewers', { application: app.id, reviewers: x.reviewers.split(',').map((r: string) => r.trim()).filter(Boolean) })}>
      <Field label="Reviewers (emails, comma separated)" name="reviewers" required={false} defaultValue={app.reviewers.join(', ')} hint={'Interviewers available: ' + memberOptions(w.members, 'interviewer').map(m => m.value).join(', ')} />
    </Form>}
    {(ratings.length > 0 || ['notes', 'messages'].some(k => imported[k].some((n: D) => n.application === app.id))) && <><h3>Imported history</h3><ul className="plain">
      {imported.notes.filter((n: D) => n.application === app.id).map((n: D) => <li key={n.id}>Comment · {n.createdAt}: {n.body}</li>)}
      {ratings.map((n: D) => <li key={n.id}>Rating · {n.stage}: {n.verdict} {n.scoreCard}</li>)}
      {imported.messages.filter((n: D) => n.application === app.id).map((n: D) => <li key={n.id}>{sentence(n.direction)} · {n.createdAt}: {n.subject}</li>)}
    </ul></>}
  </>
}
