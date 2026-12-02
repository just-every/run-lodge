import { useState } from 'react'
import type { PageProps } from './app'
import { day } from './format'
import { sentence } from './names'
import { call, Field, fileFrom, Form, readFile, Table, type D } from './shared'
import { Cutover } from './cutover'

const AREAS: D = { job: 'Jobs', member: 'Team members', candidate: 'Candidates', 'candidate-row': 'Candidate rows set aside', application: 'Applications', file: 'Files', comment: 'Comments', rating: 'Ratings', event: 'Events', 'inbound-message': 'Messages received', 'outbound-message': 'Messages sent' }
const KINDS: D = { vacancy: 'Job', candidate: 'Candidate', application: 'Application', document: 'File', 'source-member': 'Source team member', 'greenhouse-record': 'Greenhouse source record', 'imported-note': 'Comment', 'imported-rating': 'Rating', 'imported-message': 'Message' }
const batchName = (j: D) => [j.package ?? (j.source === 'greenhouse' ? 'Greenhouse export' : 'Workable export'), day(j.startedAt)].filter(Boolean).join(' · ')

/** An imported record by name, from the values the batch wrote: an undone application still names its candidate and job. */
function imported(w: D, all: D[], d: D) {
  const value = (x: D) => x.expected?.ownedValue?.value ?? {}
  const named = (id?: string) => { const x = id ? all.find(r => r.targetId === id) : undefined; return x && (value(x).name || value(x).title) }
  const v = value(d)
  const candidate = v.candidate && (w.candidates.find((c: D) => c.id === v.candidate)?.name ?? named(v.candidate))
  const name = v.name || v.title || v.subject || [candidate, named(v.vacancy)].filter(Boolean).join(' · ')
  return [KINDS[d.targetKind] ?? sentence(d.targetKind.replace(/-/g, ' ')), name].filter(Boolean).join(' · ')
}

/** What the package would bring in; the headline counts set-aside records, and a line that never became a record is listed on its own. */
function Preview({ preview, onCommit }: { preview: D; onCommit: () => Promise<void> }) {
  if (preview.report.notCarried) return <section className="card">
    <h2>Preview of {preview.report.package.name}</h2>
    <Table heads={['Harvest endpoint', 'In export', 'To carry', 'Set aside']}>{Object.entries<D>(preview.report.areas).map(([kind, counts]) =>
      <tr key={kind}><td>{kind}</td><td>{counts.input}</td><td>{counts.carried}</td><td>{counts.notCarried}</td></tr>)}</Table>
    {preview.report.notCarried.length > 0 && <ul>{preview.report.notCarried.map((row: D) =>
      <li key={row.file + ':' + row.row}>{row.file}{row.row ? ` row ${row.row}` : ''}{row.sourceId ? ` (ID ${row.sourceId})` : ''} — {row.reason}</li>)}</ul>}
    {preview.plan.diagnostics.some((d: D) => d.severity === 'warning' && d.code !== 'DUPLICATE_SOURCE') && <details>
      <summary>Source field and file notices</summary>
      <ul>{preview.plan.diagnostics.filter((d: D) => d.severity === 'warning' && d.code !== 'DUPLICATE_SOURCE').map((d: D, i: number) =>
        <li key={i}>{d.location?.artifact}{d.location?.row ? ` row ${d.location.row}` : ''} {d.message}</li>)}</ul>
    </details>}
    <button className="primary" onClick={onCommit}>Commit this exact preview</button>
  </section>
  const record = (q: D) => preview.plan.rejected.some((r: D) => r.location?.artifact === q.file && r.location?.row === q.line)
  const rows = preview.report.quarantined.filter(record), unread = preview.report.quarantined.filter((q: D) => !record(q))
  const line = (q: D, i: number) => <li key={i}>{q.file}{q.line ? ` line ${q.line}` : ''}: {q.reason}</li>
  return <section className="card">
    <h2>Preview of {preview.report.package.name}</h2>
    <p>{preview.plan.counts.input} records read · {preview.plan.counts.effects} to import · {preview.plan.counts.rejected} set aside</p>
    <Table heads={['Area', 'Records']}>{Object.entries(preview.report.areas).map(([k, n]) => <tr key={k}><td>{AREAS[k] ?? sentence(k.replace(/-/g, ' '))}</td><td>{n as number}</td></tr>)}</Table>
    {rows.length > 0 && <><h3>Rows set aside, not imported ({rows.length})</h3><ul>{rows.map(line)}</ul></>}
    {unread.length > 0 && <><h3>Lines Lodge could not read ({unread.length})</h3><ul>{unread.map(line)}</ul></>}
    {preview.report.missingAttachments.length > 0 && <><h3>Resumes named but missing from the package</h3><ul>{preview.report.missingAttachments.map((m: D) => <li key={m.candidate + m.file}>{m.name}: {m.file}</li>)}</ul></>}
    {preview.report.orphanedAttachments.length > 0 && <><h3>Files that match no candidate</h3><ul>{preview.report.orphanedAttachments.map((f: string) => <li key={f}>{f}</li>)}</ul></>}
    {preview.report.omitted.length > 0 && <><h3>Not carried over</h3><ul>{preview.report.omitted.map((o: D) => <li key={o.file}>{o.file}: {o.reason}</li>)}</ul></>}
    {preview.report.notes.map((n: string) => <p key={n} className="hint">{n}</p>)}
    <button className="primary" onClick={onCommit}>Commit this exact preview</button>
  </section>
}

function HarvestArchive() {
  const [page, setPage] = useState<D | null>(null)
  const [kind, setKind] = useState('')
  const [error, setError] = useState('')
  const load = async (endpoint: string, offset = 0) => {
    setError('')
    try {
      setPage(await call('import/greenhouse?' + new URLSearchParams({ kind: endpoint, offset: String(offset) })))
      setKind(endpoint)
    } catch (e) { setError((e as Error).message) }
  }
  return <section className="card">
    <h2>Greenhouse source records</h2>
    {!page ? <button onClick={() => load('')}>Browse source records</button> : <>
      <label>Harvest endpoint <select value={kind} onChange={e => load(e.currentTarget.value)}>
        <option value="">All endpoints</option>
        {page.kinds.map((k: string) => <option key={k}>{k}</option>)}
      </select></label>
      <p>{page.total} records</p>
      {page.rows.map((row: D) => <details key={row.id}>
        <summary>{row.kind} · {row.imported.sourceId}{row.data.name ? ' · ' + row.data.name : ''}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(row.data, null, 2)}</pre>
      </details>)}
      {page.offset > 0 && <button onClick={() => load(kind, page.offset - 50)}>Previous</button>}
      {page.next !== null && <button onClick={() => load(kind, page.next)}>Next</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export function MoveIn({ w, mutate, reload, setNotice }: PageProps) {
  const [source, setSource] = useState('workable')
  const [preview, setPreview] = useState<D | null>(null), [file, setFile] = useState<D | null>(null), [status, setStatus] = useState<D | null>(null)
  const act = async (op: string, id: string) => { const r = await call('import/' + op, { id }); setNotice(`Batch ${r.job?.state ?? 'updated'}.`); await reload(); if (op === 'status') setStatus(r) }
  return <div className="page">
    <h1>Move in</h1>
    <p className="hint">Preview a Workable full export or a ZIP of Greenhouse Harvest v3 responses. Commit keeps the people, jobs and history as records. It sends nothing and grants no access or permission to contact.</p>
    <label>Source <select value={source} onChange={e => { setSource(e.currentTarget.value); setPreview(null); setFile(null) }}>
      <option value="workable">Workable</option>
      <option value="greenhouse">Greenhouse (Harvest v3)</option>
    </select></label>
    <Form label="Preview package" onSubmit={async (values, form) => {
      const f = fileFrom(form, 'package')
      if (!f) throw new Error('Choose the export ZIP')
      const read = await readFile(f)
      setPreview(null)
      const upload = { filename: read.name, base64: read.base64, source, ...(source === 'workable' && values.fieldTemplate ? { fieldTemplate: values.fieldTemplate } : {}) }
      setFile(upload)
      setPreview(await call('import/preview', upload))
    }}><label className="wide">{source === 'greenhouse' ? 'Greenhouse Harvest ZIP' : 'Workable export ZIP'}<input key={source} type="file" name="package" accept=".zip" required /></label>
      {source === 'workable' && <Field label="Typed field mapping from job (optional)" name="fieldTemplate" required={false} options={w.vacancies.filter((v: D) => v.manages && v.customSchema?.some((f: D) => f.importColumn)).map((v: D) => ({ value: v.id, label: v.title }))} hint="Uses this job’s configured Workable CSV columns for typed fields. Imported jobs remain inert history." />}
    </Form>
    {preview && <Preview preview={preview} onCommit={async () => { const r = await call('import/commit', { ...file, fingerprint: preview.plan.fingerprint }); setPreview(null); setNotice(`Import ${r.job.state}: ${r.job.checkpoint} of ${r.job.total} records applied.`); await reload() }} />}
    <h2>Import batches</h2>
    <Table heads={['Batch', 'State', 'Progress', '']} empty="No imports yet.">{w.importJobs.map((j: D) => <tr key={j.id}><td title={j.id}>{batchName(j)}</td><td>{sentence(j.state.replace(/_/g, ' '))}{j.error ? ` · ${j.error}` : ''}</td><td>{j.checkpoint}/{j.total}</td>
      <td>{j.mine && <span className="row-actions">{['applying', 'undoing', 'rolling_back', 'failed'].includes(j.state) && <button onClick={() => act('resume', j.id)}>Resume</button>}{j.state === 'completed' && <button onClick={() => act('undo', j.id)}>Undo unchanged records</button>}<button onClick={() => act('status', j.id)}>Details</button></span>}</td></tr>)}</Table>
    {w.importJobs.some((j: D) => j.source === 'greenhouse') && <HarvestArchive />}
    <Cutover w={w} mutate={mutate} />
    {status && <section className="card"><h3>{batchName(w.importJobs.find((j: D) => j.id === status.job.id) ?? {})}</h3><p>{sentence(status.job.state.replace(/_/g, ' '))} · {status.job.checkpoint}/{status.job.total}</p>
      <p>Original files kept: {status.originals.filter((o: D) => o.status === 'retained').length} of {status.originals.length}</p>
      {status.undo?.dispositions?.length > 0 && <ul>{status.undo.dispositions.map((d: D) => <li key={d.effectId}>{imported(w, status.undo.dispositions, d)}: {d.disposition} ({d.reason})</li>)}</ul>}</section>}
  </div>
}
