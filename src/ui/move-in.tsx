import { useState } from 'react'
import type { PageProps } from './app'
import { day } from './format'
import { importSource, sentence } from './names'
import { call, Field, fileFrom, Form, readFile, Table, type D } from './shared'
import { Cutover } from './cutover'

const AREAS: D = { job: 'Jobs', member: 'Team members', candidate: 'Candidates', 'candidate-row': 'Candidate rows set aside', application: 'Applications', file: 'Files', resume: 'Resumes', 'job-interview-stage': 'Job interview stages', 'application-stage': 'Application stage history', attachment: 'Other attachments', scorecard: 'Scorecards', comment: 'Comments', rating: 'Ratings', event: 'Events', 'inbound-message': 'Messages received', 'outbound-message': 'Messages sent' }
const KINDS: D = { vacancy: 'Job', candidate: 'Candidate', application: 'Application', document: 'File', 'source-member': 'Workable team member', 'imported-note': 'Comment', 'imported-rating': 'Rating', 'imported-message': 'Message' }
const batchName = (j: D) => [j.package ?? `${importSource(j.source)} export`, day(j.startedAt)].filter(Boolean).join(' · ')

/** An imported record by name, from the values the batch wrote: an undone application still names its candidate and job. */
function imported(w: D, all: D[], d: D) {
  const value = (x: D) => x.expected?.ownedValue?.value ?? {}
  const named = (id?: string) => { const x = id ? all.find(r => r.targetId === id) : undefined; return x && (value(x).name || value(x).title) }
  const v = value(d)
  const candidate = v.candidate && (w.candidates.find((c: D) => c.id === v.candidate)?.name ?? named(v.candidate))
  const name = v.name || v.title || v.subject || [candidate, named(v.vacancy)].filter(Boolean).join(' · ')
  const kind = d.targetKind === 'imported-rating' && v.imported?.source === 'greenhouse' ? 'Scorecard' : KINDS[d.targetKind]
  return [kind ?? sentence(d.targetKind.replace(/-/g, ' ')), name].filter(Boolean).join(' · ')
}

/** What the package would bring in; the headline counts set-aside records, and a line that never became a record is listed on its own. */
function Preview({ preview, onCommit }: { preview: D; onCommit: () => Promise<void> }) {
  const record = (q: D) => preview.plan.rejected.some((r: D) => r.location?.artifact === q.file && r.location?.row === q.line)
  const rows = preview.report.quarantined.filter(record), unread = preview.report.quarantined.filter((q: D) => !record(q))
  const line = (q: D, i: number) => <li key={i}>{q.file}{q.line ? ` line ${q.line}` : ''}: {q.reason}</li>
  return <section className="card">
    <h2>Preview of {preview.report.package.name}</h2>
    <p>{preview.plan.counts.input} records read · {preview.plan.counts.effects} to import · {preview.plan.counts.rejected} set aside</p>
    <Table heads={['Area', 'Records']}>{Object.entries(preview.report.areas).map(([k, n]) => <tr key={k}><td>{AREAS[k] ?? sentence(k.replace(/-/g, ' '))}</td><td>{n as number}</td></tr>)}</Table>
    {rows.length > 0 && <><h3>Rows set aside, not imported ({rows.length})</h3><ul>{rows.map(line)}</ul></>}
    {unread.length > 0 && <><h3>Lines Lodge could not read ({unread.length})</h3><ul>{unread.map(line)}</ul></>}
    {preview.report.missingAttachments.length > 0 && <><h3>Resumes named but missing from the package</h3><ul>{preview.report.missingAttachments.map((m: D, i: number) => <li key={i}>{m.name}: {m.file}</li>)}</ul></>}
    {preview.report.orphanedAttachments.length > 0 && <><h3>Files that match no candidate</h3><ul>{preview.report.orphanedAttachments.map((f: string) => <li key={f}>{f}</li>)}</ul></>}
    {preview.report.omitted.length > 0 && <><h3>Not carried over</h3><ul>{preview.report.omitted.map((o: D) => <li key={o.file}>{o.file}: {o.reason}</li>)}</ul></>}
    {preview.report.journalFields?.length > 0 && <details><summary>Fields kept in the journal only</summary><ul>
      {preview.report.journalFields.map((row: D) => <li key={row.file}>{row.file} · {row.fields.join(', ')}</li>)}
    </ul></details>}
    {preview.report.notes.map((n: string) => <p key={n} className="hint">{n}</p>)}
    <Form compact label="Commit this exact preview" onSubmit={onCommit} />
  </section>
}

export function MoveIn({ w, mutate, reload, setNotice }: PageProps) {
  const [source, setSource] = useState('workable')
  const [review, setReview] = useState<{ input: D; preview: D } | null>(null), [status, setStatus] = useState<D | null>(null)
  const act = async (op: string, id: string) => { const r = await call('import/' + op, { id }); setNotice(`Batch ${r.job?.state ?? 'updated'}.`); await reload(); if (op === 'status') setStatus(r) }
  return <div className="page">
    <h1>Move in</h1>
    <p className="hint">Review what Lodge found before committing. Imported jobs, applications and feedback stay as history. Importing grants no access or permission to contact anyone.</p>
    <Form label="Preview package" onSubmit={async (values, form) => {
      const f = fileFrom(form, 'package')
      if (!f) throw new Error('Choose the export ZIP')
      setReview(null)
      const read = await readFile(f)
      const input = { source: values.source, filename: read.name, base64: read.base64, fieldTemplate: values.fieldTemplate || undefined }
      setReview({ input, preview: await call('import/preview', input) })
    }}>
      <label>Import source<select name="source" value={source} onChange={e => { setSource(e.target.value); setReview(null) }}>
        <option value="workable">Workable</option><option value="greenhouse">Greenhouse</option>
      </select></label>
      <label className="wide" key={source}>{source === 'greenhouse' ? 'Greenhouse snapshot ZIP' : 'Workable export ZIP'}
        <input type="file" name="package" accept=".zip" required onChange={() => setReview(null)} />
        <small>{source === 'greenhouse'
          ? 'Use Harvest V3 JSON arrays in jobs.json, candidates.json and applications.json. Add attachments.json and scorecards.json when available. Put downloaded resumes at resumes/<attachment ID>/<filename>.'
          : 'Ask Workable support for its full data export ZIP, which includes resumes.'}</small>
      </label>
      {source === 'workable' && <Field label="Typed field mapping from job (optional)" name="fieldTemplate" required={false} options={w.vacancies.filter((v: D) => v.manages && v.customSchema?.some((f: D) => f.importColumn)).map((v: D) => ({ value: v.id, label: v.title }))} hint="Uses this job’s configured Workable CSV columns for typed fields." />}
    </Form>
    {review?.input.source === source && <Preview preview={review.preview} onCommit={async () => { const r = await call('import/commit', { ...review.input, fingerprint: review.preview.plan.fingerprint }); setReview(null); setNotice(`Import ${r.job.state}: ${r.job.checkpoint} of ${r.job.total} records applied.`); await reload() }} />}
    <h2>Import batches</h2>
    <Table heads={['Batch', 'Source', 'State', 'Progress', '']} empty="No imports yet.">{w.importJobs.map((j: D) => <tr key={j.id}><td title={j.id}>{batchName(j)}</td><td>{importSource(j.source)}</td><td>{sentence(j.state.replace(/_/g, ' '))}{j.error ? ` · ${j.error}` : ''}</td><td>{j.checkpoint}/{j.total}</td>
      <td>{j.mine && <span className="row-actions">{['applying', 'undoing', 'rolling_back', 'failed'].includes(j.state) && <button onClick={() => act('resume', j.id)}>Resume</button>}{j.state === 'completed' && <button onClick={() => act('undo', j.id)}>Undo unchanged records</button>}<button onClick={() => act('status', j.id)}>Details</button></span>}</td></tr>)}</Table>
    <Cutover w={w} mutate={mutate} />
    {status && <section className="card"><h3>{batchName(w.importJobs.find((j: D) => j.id === status.job.id) ?? {})}</h3><p>{sentence(status.job.state.replace(/_/g, ' '))} · {status.job.checkpoint}/{status.job.total}</p>
      <p>Original files kept: {status.originals.filter((o: D) => o.status === 'retained').length} of {status.originals.length}</p>
      {status.undo?.dispositions?.length > 0 && <ul>{status.undo.dispositions.map((d: D) => <li key={d.effectId}>{imported(w, status.undo.dispositions, d)}: {d.disposition} ({d.reason})</li>)}</ul>}</section>}
  </div>
}
