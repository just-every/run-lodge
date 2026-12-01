import { useState } from 'react'
import type { D } from './shared'
import { markHtml } from './document-rendering'
import { useDocumentReading } from './document-reading'

export const applicationDocuments = (app: D, w: D): D[] => w.documents.filter((d: D) => d.application === app.id || app.earlier?.some((e: D) => e.application === d.application) || (d.candidate === app.candidate && !d.application))

function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>
  const parts = []; let start = 0, at = text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase())
  while (at >= 0) { parts.push(text.slice(start, at), <mark key={at}>{text.slice(at, at + term.length)}</mark>); start = at + term.length; at = text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase(), start) }
  parts.push(text.slice(start)); return <>{parts}</>
}

function Reader({ doc }: { doc: D }) {
  const { reading, error } = useDocumentReading(doc)
  const [query, setQuery] = useState('')
  const term = query.trim(), matches = reading?.pages.reduce((n, p) => n + (term ? p.text.toLocaleLowerCase().split(term.toLocaleLowerCase()).length - 1 : 0), 0) ?? 0
  return <div className="document-reader" aria-label={`Reading ${doc.name}`}>
    {error ? <p role="alert">{error}</p> : !reading ? <p role="status">Opening document…</p> : <>
      <label>Search in document<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {term && <p role="status">{matches} {matches === 1 ? 'match' : 'matches'}</p>}
      {reading.pages.map((page, index) => <article className="reading-page" key={index} aria-label={`Page ${index + 1}`}>
        {page.image && <img src={page.image} alt={`Page ${index + 1} of ${doc.name}`} />}
        {page.html ? <div className="word-reading" dangerouslySetInnerHTML={{ __html: markHtml(page.html, term) }} /> : page.text ? <p className="pre document-text"><Highlight text={page.text} term={term} /></p> : <p className="hint">No searchable text on this page.</p>}
      </article>)}
    </>}
  </div>
}

export function DocumentViewer({ documents }: { documents: D[] }) {
  const [selected, setSelected] = useState('')
  const doc = documents.find(d => d.id === selected)
  if (!documents.length) return <p className="hint">No documents you can read.</p>
  return <section className="inline-documents" aria-label="Inline documents">
    <label>Read a document<select value={doc?.id ?? ''} onChange={e => setSelected(e.target.value)}><option value="">Choose a document</option>{documents.map(d => <option key={d.id} value={d.id}>{d.name}{d.restricted ? ' (restricted)' : ''}</option>)}</select></label>
    {doc && <><p><a href={`/api/lodge/download/document/${doc.id}`}>Download original: {doc.name}</a></p><Reader key={doc.id} doc={doc} /></>}
  </section>
}
