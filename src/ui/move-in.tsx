import { useRef, useState } from 'react'
import type { PageProps } from './app'
import { day } from './format'
import { importSourceName, sentence } from './names'
import { call, Field, fileFrom, Form, readFile, Table, type D } from './shared'
import { Cutover } from './cutover'

const AREAS: D = { job: 'Jobs', resume: 'Resumes', scorecard: 'Scorecards', vacancy: 'Jobs', member: 'Team members', candidate: 'Candidates', 'candidate-row': 'Candidate rows set aside', application: 'Applications', 'stage-event': 'Stage history entries', row: 'Rows set aside', file: 'Files', comment: 'Comments', rating: 'Ratings', event: 'Events', 'inbound-message': 'Messages received', 'outbound-message': 'Messages sent' }
const KINDS: D = { vacancy: 'Job', candidate: 'Candidate', application: 'Application', document: 'File', 'source-member': 'Workable team member', 'imported-note': 'Comment', 'imported-rating': 'Rating', 'imported-message': 'Message' }
const batchName = (j: D) => [j.package ?? importSourceName(j.source) + ' export', day(j.startedAt)].filter(Boolean).join(' · ')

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
    <p>{preview.plan.counts.input} records reviewed · {preview.plan.counts.effects} to import · {preview.plan.counts.rejected} set aside</p>
    <Table heads={['Area', 'Records']}>{Object.entries(preview.report.areas).map(([k, n]) => <tr key={k}><td>{AREAS[k] ?? sentence(k.replace(/-/g, ' '))}</td><td>{n as number}</td></tr>)}</Table>
    {rows.length > 0 && <><h3>Rows set aside, not imported ({rows.length})</h3><ul>{rows.map(line)}</ul></>}
    {unread.length > 0 && <><h3>Lines Lodge could not read ({unread.length})</h3><ul>{unread.map(line)}</ul></>}
    {preview.report.missingAttachments.length > 0 && <><h3>Resumes named but missing from the package</h3><ul>{preview.report.missingAttachments.map((m: D, i: number) => <li key={i}>{m.name}: {m.file}</li>)}</ul></>}
    {preview.report.orphanedAttachments.length > 0 && <><h3>Files that match no candidate</h3><ul>{preview.report.orphanedAttachments.map((f: string) => <li key={f}>{f}</li>)}</ul></>}
    {preview.report.omitted.length > 0 && <><h3>Not carried over</h3><ul>{preview.report.omitted.map((o: D) => <li key={o.file}>{o.file}: {o.reason}</li>)}</ul></>}
    {preview.report.csvCoverage && <details><summary>CSV row counts and fields without a Lodge mapping</summary>
      <Table heads={['Source file', 'Readable rows', 'Unreadable rows', 'Original file', 'Unmapped columns (populated rows)']}>
        {preview.report.csvCoverage.map((table: D) => <tr key={table.file}><td>{table.file}</td><td>{table.rows}</td><td>{table.unreadable}</td>
          <td>{table.originalRetained ? 'Retained on commit' : 'Unavailable'}</td>
          <td>{table.unmapped.length ? table.unmapped.map((field: D) => `${field.column} (${field.populated})`).join(', ') : 'None'}</td></tr>)}
      </Table>
    </details>}
    {preview.report.journalFields?.length > 0 && <details><summary>Fields kept in the journal only</summary><ul>
      {preview.report.journalFields.map((row: D) => <li key={row.file}>{row.file} · {row.fields.join(', ')}</li>)}
    </ul></details>}
    {preview.report.notes.map((n: string) => <p key={n} className="hint">{n}</p>)}
    <Form label="Commit this exact preview" onSubmit={onCommit} />
  </section>
}

export function MoveIn({ w, mutate, reload, setNotice }: PageProps) {
  const [source, setSource] = useState('workable')
  const [review, setReview] = useState<{ upload: D; preview: D } | null>(null)
  const [status, setStatus] = useState<D | null>(null)
  const [busy, setBusy] = useState(false), [batchError, setBatchError] = useState('')
  const revision = useRef(0)
  const lever = source === 'lever'
  const act = async (op: string, id: string) => {
    setBusy(true)
    setBatchError('')
    try {
      const result = await call('import/' + op, { id })
      setNotice(`Batch ${result.job.state}.`)
      if (op === 'status') setStatus(result)
      else { setStatus(null); await reload() }
    } catch (error) {
      setBatchError((error as Error).message)
    } finally { setBusy(false) }
  }
  return <div className="page">
    <h1>Move in</h1>
    <label>Import source<select value={source} onChange={e => { revision.current++; setSource(e.target.value); setReview(null) }}>
      <option value="workable">Workable</option>
      <option value="lever">Lever</option>
      <option value="greenhouse">Greenhouse</option>
    </select></label>
    <p className="hint">{lever ? 'In Lever Visual Insights, download all rows of the Opportunities CSV. For posting descriptions and jobs without applications, ZIP it together with the Job Postings CSV.' : source === 'greenhouse' ? 'Upload either a Business Intelligence Connector S3 CSV ZIP or a Harvest V3 JSON ZIP assembled from one Greenhouse snapshot.' : 'Ask Workable support for the full data export ZIP to include resumes.'} Preview the package before committing the records as hiring history.</p>
    <Form key={source} label="Preview package" onSubmit={async (values, form) => {
      const f = fileFrom(form, 'package')
      if (!f) throw new Error('Choose the export file')
      const request = ++revision.current
      setReview(null)
      const read = await readFile(f)
      const upload = { filename: read.name, base64: read.base64, source, fieldTemplate: values.fieldTemplate || undefined }
      const preview = await call('import/preview', upload)
      if (request === revision.current) setReview({ upload, preview })
    }}><label className="wide">{lever ? 'Lever export CSV or ZIP' : importSourceName(source) + ' export ZIP'}<input type="file" name="package" accept={lever ? '.csv,.zip' : '.zip'} required onChange={() => { revision.current++; setReview(null) }} /></label>
      {source === 'workable' && <Field label="Typed field mapping from job (optional)" name="fieldTemplate" required={false} options={w.vacancies.filter((v: D) => v.manages && v.customSchema?.some((f: D) => f.importColumn)).map((v: D) => ({ value: v.id, label: v.title }))} hint="Uses this job’s configured Workable CSV columns for typed fields. Imported jobs remain inert history." />}
    </Form>
    {review && <Preview preview={review.preview} onCommit={async () => {
      const r = await call('import/commit', { ...review.upload, fingerprint: review.preview.plan.fingerprint })
      setReview(current => current === review ? null : current)
      setStatus(null)
      setNotice(`Import ${r.job.state}: ${r.job.checkpoint} of ${r.job.total} records applied.`)
      await reload()
    }} />}
    <h2>Import batches</h2>
    {batchError && <p role="alert">{batchError}</p>}
    <Table heads={['Batch', 'Source', 'State', 'Progress', '']} empty="No imports yet.">{w.importJobs.map((j: D) => <tr key={j.id}><td title={j.id}>{batchName(j)}</td><td>{importSourceName(j.source)}</td><td>{sentence(j.state.replace(/_/g, ' '))}{j.error ? ` · ${j.error}` : ''}</td><td>{j.checkpoint}/{j.total}</td>
      <td>{j.mine && <span className="row-actions">{['queued', 'applying', 'undoing', 'rolling_back', 'failed'].includes(j.state) && <button disabled={busy} onClick={() => act('resume', j.id)}>Resume</button>}{j.state === 'completed' && <button disabled={busy} onClick={() => act('undo', j.id)}>Undo unchanged records</button>}<button disabled={busy} onClick={() => act('status', j.id)}>Details</button></span>}</td></tr>)}</Table>
    <Cutover w={w} mutate={mutate} />
    {status && <section className="card"><h3>{batchName(w.importJobs.find((j: D) => j.id === status.job.id) ?? {})}</h3><p>{sentence(status.job.state.replace(/_/g, ' '))} · {status.job.checkpoint}/{status.job.total}</p>
      <p>Original files kept: {status.originals.filter((o: D) => o.status === 'retained').length} of {status.originals.length}</p>
      {status.job.namespace === 'lever' && <ul>{status.originals.filter((o: D) => o.kind === 'artifact' && o.status === 'retained').map((o: D) =>
        <li key={o.sha256}><a href={`/api/lodge/download/import/${status.job.id}/${o.sha256}`}>Download {o.name}</a></li>)}</ul>}
      {status.undo?.dispositions?.length > 0 && <ul>{status.undo.dispositions.map((d: D) => <li key={d.effectId}>{imported(w, status.undo.dispositions, d)}: {d.disposition} ({d.reason})</li>)}</ul>}</section>}
  </div>
}
