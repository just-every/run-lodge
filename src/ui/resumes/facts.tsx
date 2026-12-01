import { useMemo } from 'react'
import { extractResume, hasReadableResumeText, MAX_RESUME_TEXT_LENGTH } from '../../lodge/resumes/extraction'
import { useDocumentReading } from '../document-reading'
import type { D } from '../shared'

const sections = [['employment', 'Employment'], ['education', 'Education'], ['skills', 'Skills']] as const

export function ResumeFacts({ doc }: { doc: D }) {
  const { reading, error } = useDocumentReading(doc, true)
  const facts = useMemo(() => {
    const source = reading?.pages.map(page => page.text).join('\n\n').trim()
    return source && source.length <= MAX_RESUME_TEXT_LENGTH && hasReadableResumeText(source) ? extractResume(source) : null
  }, [reading])

  return <section className="reading-page" aria-label={`Resume facts: ${doc.name}`}>
    <h5>From the resume</h5>
    {error || (reading && !facts) ? <p role="status">Could not extract resume facts from {doc.name}. Review the original file.</p>
      : !facts ? <p role="status">Reading resume…</p>
      : <>
        <p className="hint">Excerpts extracted locally. Check them against {doc.name}.</p>
        <dl>{sections.map(([key, label]) => <div key={key}>
          <dt>{label}</dt>
          {facts[key].length ? facts[key].map((fact, index) => <dd key={index}>
            {fact.value !== fact.passage && <p>{fact.value}</p>}
            <blockquote>{fact.passage}</blockquote>
          </dd>) : <dd>No {label.toLowerCase()} found in the resume text.</dd>}
        </div>)}</dl>
      </>}
  </section>
}
