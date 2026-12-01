import { useRef, useState } from 'react'
import type { PageProps } from './app'
import { call, Field, Form, type D } from './shared'

export type ProspectDraft = { pageUrl: string; selectedText: string }

export function prospectDraft(hash: string): ProspectDraft | null {
  const params = new URLSearchParams(hash.slice(1))
  const pageUrl = params.get('prospect-url')
  return pageUrl ? { pageUrl, selectedText: params.get('prospect-text') ?? '' } : null
}

export function ProspectCapture({ draft, dismiss, w, go, reload }: Pick<PageProps, 'w' | 'go' | 'reload'> & {
  draft: ProspectDraft; dismiss: () => void
}) {
  const [review, setReview] = useState<{ input: D; stamp: string; matches: D[]; canCreate: boolean }>()
  const [saved, setSaved] = useState<D>()
  const edits = useRef(0)
  const jobs = w.prospectCaptureJobs

  async function save(candidate?: string) {
    if (!review) return
    const result = await call('prospect-capture/save', { ...review.input, stamp: review.stamp, candidate })
    setSaved(result)
    await reload()
  }
  const open = (application: string, vacancy: string) => {
    dismiss()
    go('Applications', { app: application, job: vacancy })
  }
  return <section className="card" aria-labelledby="prospect-capture-heading">
    <h2 id="prospect-capture-heading">Review browser capture</h2>
    {saved ? <>
      <p role="status">Prospect added to {jobs.find((job: D) => job.id === saved.vacancy)?.title ?? 'the job'}.</p>
      {saved.application && <button type="button" onClick={() => open(saved.application, saved.vacancy)}>Open application</button>}
    </> : jobs.length === 0 ? <p>No open jobs are available for you to source.</p> : <>
      <p className="hint">Review the URL and edit or remove the selected text before saving.</p>
      <div onChange={() => { edits.current++; setReview(undefined) }}>
        <Form label="Check for matches" onSubmit={async input => {
          const revision = edits.current
          setReview(undefined)
          const result = await call('prospect-capture/preview', input)
          if (edits.current === revision) setReview({ input, stamp: result.stamp, matches: result.matches, canCreate: result.canCreate })
        }}>
          <Field label="Page URL" name="pageUrl" type="url" wide defaultValue={draft.pageUrl} />
          <Field label="Selected text" name="selectedText" type="textarea" wide required={false} defaultValue={draft.selectedText} />
          <Field label="Name" name="name" />
          <Field label="Email" name="email" type="email" required={false} />
          <Field label="Phone" name="phone" required={false} />
          <Field label="Headline" name="headline" required={false} />
          <Field label="Job" name="vacancy" defaultValue={jobs.length === 1 ? jobs[0].id : ''} options={jobs.map((job: D) => ({ value: job.id, label: job.title }))} />
          <Field label="Basis for keeping their details" name="consentNote" />
        </Form>
      </div>
      {review && <div>
        <h3>{review.matches.length ? 'Possible matches' : 'No matches found'}</h3>
        {review.matches.length > 0 && <ul className="plain">{review.matches.map((match, i) => <li key={i}>
          <p><strong>{match.name}</strong> · {match.reasons.join(', ')}{match.onJob && ' · Already on this job'}</p>
          {match.application && <button type="button" onClick={() => open(match.application, review.input.vacancy)}>Open existing application</button>}
          {match.candidate && <Form compact label={'Add ' + match.name + ' to this job'} onSubmit={() => save(match.candidate)} />}
        </li>)}</ul>}
        {review.canCreate && <Form compact label={review.matches.length ? 'Add as a different person' : 'Add prospect to job'} onSubmit={() => save()} />}
      </div>}
    </>}
    <button className="link" type="button" onClick={dismiss}>{saved ? 'Close capture' : 'Discard capture'}</button>
  </section>
}
