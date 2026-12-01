import { Fragment, useState } from 'react'
import { EsignPanel } from './esign'
import { OfferDocument, OfferForm } from './offer-form'
import type { PageProps } from './app'
import { amount, day, money } from './format'
import { person, sentence, tone } from './names'
import { call, Field, fileFrom, Form, memberOptions, readFile, Status, type D } from './shared'

const purpose = (p: string) => sentence(p.replace(/-/g, ' '))

function approvalState(x: D, w: D) {
  if (x.approvedNow) return <Status tone="good">approved</Status>
  if (x.approval?.status === 'pending' && x.approval.version === x.version) return <Status tone="warn">awaiting {person(w, x.approval.approver)}</Status>
  if (x.approval && x.approval.version !== x.version) return <Status>changed since approval request</Status>
  return <Status>{x.approval?.status ?? 'draft'}</Status>
}

export function Messages({ app, w, mutate }: { app: D; w: D; mutate: PageProps['mutate'] }) {
  const list = w.messages.filter((m: D) => m.application === app.id && !m.rejection)
  return <section className="card">
    <h3>Messages to the candidate</h3>
    <p><a href={`/capture/candidate/${app.candidate}`}>Captured outside email</a> · <a href="/capture">Your capture queue</a></p>
    <p className="hint">Lodge sends nothing. An approved message downloads as an email file to send from your own mailbox.</p>
    {list.map((m: D) => <article key={m.id} className="card"><h4>{m.subject} {approvalState(m, w)}</h4><p>To {m.to} · {purpose(m.purpose)}</p><p className="pre">{m.body}</p>
      {m.templateDraft && <p>Template {m.templateDraft.name} · {m.templateDraft.language} · version {m.templateDraft.version} · language reviewed by {m.templateDraft.reviewedBy}. Frozen when this draft was created.</p>}
      {m.approvedNow ? <a href={`/api/lodge/download/message/${m.id}`}>Download approved message (.eml)</a>
        : <Form label="Request approval" compact onSubmit={x => mutate('request-message-approval', { id: m.id, approver: x.approver })}><Field label="Approver" name="approver" options={memberOptions(w.members, 'manager')} /></Form>}
      <details><summary>Edit (needs approval again)</summary><Form label="Save message" onSubmit={x => mutate('message', { id: m.id, application: app.id, purpose: m.purpose, to: x.to, subject: x.subject, body: x.body })}>
        <Field label="To" name="to" defaultValue={m.to} /><Field label="Subject" name="subject" defaultValue={m.subject} /><Field label="Message" name="body" type="textarea" wide defaultValue={m.body} />
      </Form></details>
    </article>)}
    <details><summary>Draft a message</summary><Form label="Save draft" reset onSubmit={x => mutate('message', { application: app.id, purpose: x.purpose, subject: x.subject, body: x.body })}>
      <Field label="Purpose" name="purpose" options={['acknowledgement', 'interview-invitation', 'availability-request', 'reminder', 'rejection', 'offer', 'other'].map(p => ({ value: p, label: purpose(p) }))} />
      <Field label="Subject" name="subject" /><Field label="Message" name="body" type="textarea" wide />
    </Form></details>
  </section>
}

function HandoffReview({ offer, mutate }: { offer: D; mutate: PageProps['mutate'] }) {
  const [review, setReview] = useState<D>(), [error, setError] = useState(''), [loading, setLoading] = useState(false)
  async function load() {
    setLoading(true)
    setError('')
    try { setReview(await call('handoff-review/' + offer.id)) }
    catch (e) { setReview(undefined); setError((e as Error).message) }
    finally { setLoading(false) }
  }
  const employee = review?.employee, terms = review?.offerTerms
  const editable = review?.mappings.filter((field: D) => field.missing) ?? []
  const fields = review ? [
    ['Name', employee.name], ['Email', employee.email], ['Job title', employee.title],
    ['Department', employee.department], ['Manager', employee.manager], ['Work location', employee.location],
    ['Work mode', employee.workMode], ['Employment type', employee.employmentType],
    ...(Object.hasOwn(employee, 'phone') ? [['Candidate phone', employee.phone]] : []),
    ...(Object.hasOwn(employee, 'candidateLocation') ? [['Candidate location', employee.candidateLocation]] : []),
    ['Pay', money(employee.pay)], ['Start date', employee.startDate], ['Opening ID', review.opening?.id ?? 'Unassigned'],
  ] : []
  return <section className="card" aria-label="Signed-offer handoff">
    <h5>Signed-offer handoff {review?.packet && <Status tone="good">Ready for HR</Status>}</h5>
    <button type="button" disabled={loading} onClick={load}>{review ? 'Refresh handoff preview' : 'Review HR handoff'}</button>
    {error && <p role="alert">{error}</p>}
    {review && <div key={review.version}>
      <p className="hint">Download the authorized packet to use in your HR system. Employee creation and confirmation happen there.</p>
      <h6>Employee fields</h6>
      <dl className="terms">{fields.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value ? <code>{value}</code> : 'Missing'}</dd></Fragment>)}</dl>
      <h6>Approved offer terms</h6>
      <p className="pre">{terms.terms || 'No additional terms.'}</p>
      {terms.bonus > 0 && <p>Bonus {amount(terms.bonus, employee.pay.currency)}</p>}
      {terms.equity && <p className="pre">Equity {terms.equity}</p>}
      {terms.contingencies && <p className="pre">Contingencies {terms.contingencies}</p>}
      {terms.conditional && <p>Conditional offer</p>}
      <h6>Signed documents</h6>
      <p>{sentence(review.signature.label)}</p>
      {review.signature.attestedBy && <p>Attested by {review.signature.attestedBy}{review.signature.differences && <span className="pre"> · Differences {review.signature.differences}</span>}</p>}
      {review.signature.artifacts.length > 0 && <ul>{review.signature.artifacts.map((artifact: D) => <li key={artifact.document}>
        <a href={`/api/lodge/download/document/${artifact.document}`}>{artifact.name}</a>
        <small> · {artifact.intact ? <>SHA-256 <code>{artifact.sha256}</code></> : 'Document verification failed'}</small>
      </li>)}</ul>}
      {editable.length > 0 && <Form label="Save employee mappings" onSubmit={async mappings => {
        await mutate('handoff-mappings', { id: offer.id, version: review.version, mappings })
        await load()
      }}>
        {editable.map((field: D) => <Field key={field.key} label={field.label} name={field.key} defaultValue={field.value} required={false} />)}
      </Form>}
      {review.blockers.length > 0 ? <ul className="warn">{review.blockers.map((blocker: string) => <li key={blocker}>{blocker}</li>)}</ul>
        : review.packet ? <p>Authorized by {review.packet.authorizedBy} · Version <code>{review.version.slice(0, 12)}</code> · <a href={`/api/lodge/download/hr-packet/${offer.id}/${review.version}`}>Download Ready for HR packet (JSON)</a></p>
          : <Form label="Authorize Ready for HR packet" compact onSubmit={async x => {
            await mutate('handoff-authorize', { id: offer.id, version: review.version, confirmContingencies: x.confirmContingencies })
            await load()
          }}>
            {(terms.conditional || terms.contingencies) && <label className="check"><input type="checkbox" name="confirmContingencies" required /> I confirm the employer cleared the offer contingencies</label>}
          </Form>}
    </div>}
  </section>
}

export function Offers({ app, v, w, mutate }: { app: D; v?: D; w: D; mutate: PageProps['mutate'] }) {
  const list = w.offers.filter((o: D) => o.application === app.id)
  const hasDraft = list.some((o: D) => o.status === 'draft')
  return <section className="card">
    <h3>Offer</h3>
    {list.map((o: D) => <article key={o.id} id={'offer-' + o.id} className="card">
      <h4>{o.title} · {money(o.salary)} · starts {day(o.startDate)}{o.opening && ` · opening ${v?.openings?.find((x: D) => x.id === o.opening)?.code ?? ''}`} {o.status === 'draft' ? approvalState(o, w) : <Status tone={tone(o.status)}>{o.status}</Status>}</h4>
      {o.status === 'draft' && o.replaces && <p className="hint">Replacement offer. The current signed start date stays in the HR handoff until this offer is fully signed.</p>}
      {o.signature && o.signature.kind !== 'native' && <p className="hint"><strong>{o.signature.label[0].toUpperCase() + o.signature.label.slice(1)}.</strong> Signed original <a href={`/api/lodge/download/document/${o.signature.document}`}>on file</a> ({o.signature.method === 'hris' ? 'signed in the HR system' : o.signature.method === 'paper' ? 'signed on paper' : 'signed in another tool'}), SHA-256 {o.signature.sha256.slice(0, 12)}…, attested by {person(w, o.signature.attestedBy)}{o.signature.differences ? `; differences: ${o.signature.differences}` : '; no differences named'}.</p>}
      {o.rangeWarning && <p className="warn">{o.rangeWarning}.</p>}
      {o.conditional && <p className="hint">Conditional offer: any background check comes after it.</p>}
      {o.terms && <p className="pre">{o.terms}</p>}
      <OfferDocument offer={o} app={app} v={v} w={w} mutate={mutate} />
      <EsignPanel offer={o} app={app} w={w} mutate={mutate} />
      <p><a href={`/api/lodge/download/packet/${o.id}`}>Approval packet (JSON)</a>{o.status === 'accepted' && <> · <a href={`/api/lodge/download/handoff/${o.id}`}>Recorded acceptance (JSON)</a></>}</p>
      {w.handoffReviews?.offers.includes(o.id) && <HandoffReview offer={o} mutate={mutate} />}
      {!w.actor.agent && app.status === 'hired' && o.status === 'accepted' && o.signature?.kind === 'native' && !hasDraft && <details><summary>Revise start date and re-sign</summary>
        <Form label="Prepare replacement offer" compact onSubmit={x => mutate('offer-revise-start-date', { id: o.id, startDate: x.startDate })}>
          <Field label="New start date" name="startDate" type="date" defaultValue={o.startDate} />
        </Form>
      </details>}
      {o.status === 'draft' && <>
        {!o.approvedNow && o.document && <Form label="Request document approval" compact onSubmit={() => mutate('request-offer-approval', { id: o.id })}><p>Routed to {person(w, o.rangeWarning ? o.document.exceptionApprover : o.document.normalApprover)}{o.rangeWarning ? ' for the compensation exception' : ''}.</p></Form>}
        {!o.approvedNow && !o.document && <Form label="Request offer approval" compact onSubmit={x => mutate('request-offer-approval', { id: o.id, approver: x.approver })}><Field label="Approver" name="approver" options={memberOptions(w.members, 'approver')} /></Form>}
        {o.replaces ? <Form label="Withdraw replacement offer" compact onSubmit={x => mutate('offer-outcome', { id: o.id, outcome: 'withdrawn', reason: x.reason })}>
          <Field label="Reason" name="reason" />
        </Form> : <Form label="Record outcome" compact onSubmit={x => mutate('offer-outcome', { id: o.id, outcome: x.outcome, reason: x.reason })}>
          <Field label="Outcome" name="outcome" options={[{ value: 'accepted', label: 'Accepted' }, { value: 'declined', label: 'Declined' }, { value: 'withdrawn', label: 'Withdrawn by us' }]} />
          <Field label="Note" name="reason" />
        </Form>}
        {o.approvedNow && !o.replaces && <details><summary>Signed outside Lodge</summary>
          <Form label="Record the signed original" compact onSubmit={async (x, form) => {
            const file = fileFrom(form, 'signed')
            if (!file) throw new Error('Choose the signed file')
            await mutate('offer-signed-outside', { id: o.id, method: x.method, differences: x.differences, attest: x.attest === true, ...await readFile(file) })
          }}>
            <label>Signed original (file)<input type="file" name="signed" required /></label>
            <Field label="How it was signed" name="method" options={[{ value: 'paper', label: 'On paper' }, { value: 'hris', label: 'In the HR system' }, { value: 'other-tool', label: 'In another tool' }]} />
            <Field label="Differences from the approved offer (optional)" name="differences" required={false} />
            <label className="check"><input type="checkbox" name="attest" required /> I attest this file is the signed version of the approved offer</label>
          </Form>
        </details>}
      </>}
    </article>)}
    {app.status === 'active' && !hasDraft && <details><summary>Prepare an offer</summary><OfferForm app={app} v={v} w={w} mutate={mutate} /></details>}
  </section>
}
