import { useEffect, useRef, useState } from 'react'
import type { PageProps } from './app'
import { person } from './names'
import { when } from './format'
import { InterviewNotes } from './scorecards'
import { call, Check, Field, Form, Status, type D } from './shared'

const LABELS: D = { 'strong-no': 'Strong no', no: 'No', yes: 'Yes', 'strong-yes': 'Strong yes' }

/** One interview's kit, opened from its calendar invitation: what to ask, what it assesses, and its own scorecard. */
export function Kit({ id, w, mutate, close }: { id: string; w: D; mutate: PageProps['mutate']; close: () => void }) {
  const [kit, setKit] = useState<D>(), [error, setError] = useState('')
  const request = useRef(0)
  const load = async () => {
    const current = ++request.current
    try {
      const result = await call('kit/' + id + '?review=transcript')
      if (current === request.current) { setKit(result); setError('') }
    } catch (e) {
      if (current === request.current) { setKit(undefined); setError((e as Error).message) }
    }
  }
  useEffect(() => { load() }, [id])
  if (error) return <div className="page narrow"><h1>Interview kit</h1><p role="alert">{error}</p><button onClick={close}>Back to the workspace</button></div>
  if (!kit) return <div className="page narrow"><p>Opening the interview kit…</p></div>
  const card = kit.scorecard, open = !card || card.status !== 'submitted'
  return <div className="page narrow">
    <p><button className="link" onClick={close}>Back to the workspace</button></p>
    <h1>Interview kit: {kit.interview.title.split(':')[0]}</h1>
    <p className="lead">{kit.candidate.name} · {kit.vacancy.title}{kit.interview.start ? ` · ${when(kit.interview.start)}` : ''} · {kit.interview.durationMinutes} min{kit.interview.location ? ` · ${kit.interview.location}` : ''}</p>
    {kit.purpose && <section className="card"><h2>Purpose</h2><p className="pre">{kit.purpose}</p></section>}
    <section className="card"><h2>What this interview assesses</h2><ul>{kit.focus.map((c: D) => <li key={c.id}><strong>{c.name}</strong>: {c.description}</li>)}</ul></section>
    <section className="card"><h2>Questions</h2>{kit.questions.length ? <ol>{kit.questions.map((q: D, i: number) => <li key={i}><strong>{q.text}</strong>{q.guidance && <p className="hint">{q.guidance}</p>}</li>)}</ol> : <p className="empty">No questions written for this interview.</p>}</section>
    <section className="card"><h2>Resume and documents</h2>{kit.resume.length ? <ul>{kit.resume.map((d: D) => <li key={d.id}><a href={`/api/lodge/download/document/${d.id}`}>{d.name}</a></li>)}</ul> : <p className="empty">No documents you can open.</p>}</section>
    {kit.transcriptReview && <TranscriptReview kit={kit} w={w} refresh={load} save={async (op, body) => { try { await mutate(op, body) } finally { await load() } }} />}
    {kit.canWriteNotes && <section className="card"><h2>Your private interview notes</h2>
      <InterviewNotes notes={kit.notes} />
      <Form label="Save private note" compact reset onSubmit={async x => { await mutate('note', { application: kit.application, interview: kit.interview.id, text: x.text }); await load() }}>
        <Field label="Interview notes" name="text" type="textarea" wide />
      </Form>
    </section>}
    {kit.feedback && <section className="card"><h2>Released feedback</h2><p>{Object.entries(kit.feedback.counts).map(([r, n]) => `${LABELS[r]} ${n}`).join(' · ')}</p></section>}
    <section className="card"><h2>Your scorecard for this interview</h2>
      {!open && <p>{LABELS[card.recommendation]} <Status tone="good">submitted {when(card.submittedAt)}</Status></p>}
      {open && kit.interview.participants.includes(w.actor.email) && <Form label="Save scorecard" onSubmit={async x => { await mutate('scorecard', { application: kit.application, interview: kit.interview.id, submit: x.submit === true, recommendation: x.recommendation || undefined, takeaways: x.takeaways, ratings: Object.fromEntries(kit.focus.map((k: D) => [k.id, x['rating-' + k.id] || null])), evidence: Object.fromEntries(kit.focus.map((k: D) => [k.id, x['evidence-' + k.id]])) }); await load() }}>
        {kit.focus.map((k: D) => <fieldset key={k.id} className="wide"><legend>{k.name}</legend>
          <Field label={`Kit rating for ${k.name} (1–4)`} name={'rating-' + k.id} required={false} defaultValue={card?.ratings?.[k.id] ?? ''} options={['1', '2', '3', '4'].map(n => ({ value: n, label: n }))} />
          <Field label={`Kit evidence for ${k.name}`} name={'evidence-' + k.id} type="textarea" required={false} defaultValue={card?.evidence?.[k.id]} /></fieldset>)}
        <Field label="Overall call" name="recommendation" required={false} defaultValue={card?.recommendation ?? ''} options={Object.entries(LABELS).map(([value, label]) => ({ value, label: label as string }))} />
        <Field label="Your take-aways" name="takeaways" type="textarea" required={false} defaultValue={card?.takeaways} />
        <label className="check wide"><input type="checkbox" name="submit" /> Submit this interview’s scorecard</label>
      </Form>}
      {open && !kit.interview.participants.includes(w.actor.email) && <p className="empty">Panel: {kit.interview.participants.map((p: string) => person(w, p)).join(', ')}.</p>}
    </section>
  </div>
}

const CONSENT = [{ value: 'agreed', label: 'Agreed' }, { value: 'declined', label: 'Declined' }]
const decisionLabel = (value: string | null) => CONSENT.find(option => option.value === value)?.label ?? 'Awaiting decision'

function TranscriptReview({ kit, w, refresh, save }: { kit: D; w: D; refresh: () => Promise<void>; save: (op: string, body: D) => Promise<void> }) {
  const review = kit.transcriptReview, interview = kit.interview.id
  const transcript = review.transcript, version = transcript?.version ?? 0
  const own = review.panelDecisions.find((p: D) => p.email === w.actor.email)
  const contents = transcript?.passages.map((p: D) => `${p.timestamp} ${p.text}`).join('\n') ?? ''
  return <section className="card">
    <h2>Transcript review</h2>
    <ul><li>Candidate — {decisionLabel(review.candidateDecision)}</li>
      {review.panelDecisions.map((p: D) => <li key={p.email}>{person(w, p.email)} — {decisionLabel(p.decision)}</li>)}</ul>
    <button type="button" onClick={refresh}>Refresh transcript review</button>
    {review.candidate && <Form key={'candidate-' + review.candidateVersion} label="Save candidate decision" compact onSubmit={x => save('transcript-consent', { interview, participant: 'candidate', decision: x.decision, policyConfirmed: x.policyConfirmed, version: review.candidateVersion })}>
      <Field label="Candidate’s decision about recording" name="decision" options={CONSENT} defaultValue={review.candidateDecision ?? ''} />
      <Check label="I confirmed that employer policy permits recording this interview" name="policyConfirmed" defaultChecked={review.candidateDecision === 'agreed'} />
    </Form>}
    {review.panel && own && <Form key={'self-' + own.version} label="Save my consent decision" compact onSubmit={x => save('transcript-consent', { interview, participant: 'self', decision: x.decision, version: own.version })}>
      <Field label="My decision about recording" name="decision" options={CONSENT} defaultValue={own.decision ?? ''} />
    </Form>}
    {!review.consented && <p role="status">Transcript entry opens when the candidate and every interviewer agree and a hiring manager confirms employer policy.</p>}
    {review.panel && review.consented && review.editable && <Form key={version} label={version ? 'Save transcript correction' : 'Save transcript'} onSubmit={x => save('save-transcript', { interview, version, text: x.transcript })}>
      <Field label="Timestamped transcript" name="transcript" type="textarea" wide defaultValue={contents} hint="Paste one passage per line. Start with MM:SS or HH:MM:SS, then a space and the passage." />
    </Form>}
    {transcript && !review.editable && <p className="pre">{contents}</p>}
    {transcript && review.editable && kit.focus.length > 0 && <Form key={'cite-' + version} label="Save cited private note" compact reset onSubmit={x => save('note', { application: kit.application, interview, text: x.text, citation: { version, passage: x.passage, criterion: x.criterion } })}>
      <Field label="Transcript passage" name="passage" wide options={transcript.passages.map((p: D, i: number) => ({ value: String(i), label: `${p.timestamp} ${p.text.length > 100 ? p.text.slice(0, 100) + '…' : p.text}` }))} />
      <Field label="Rubric criterion" name="criterion" options={kit.focus.map((c: D) => ({ value: c.id, label: c.name }))} />
      <Field label="Observation" name="text" type="textarea" required={false} wide hint="Only you can see this saved note, including after feedback release." />
    </Form>}
  </section>
}
