import { EsignPanel } from './esign'
import { OfferDocument, OfferForm } from './offer-form'
import type { PageProps } from './app'
import { day, money } from './format'
import { person, sentence, tone } from './names'
import { Field, fileFrom, Form, memberOptions, readFile, Status, type D } from './shared'

const purpose = (p: string) => sentence(p.replace(/-/g, ' '))

function approvalState(x: D, w: D) {
  if (x.approvedNow) return <Status tone="good">approved</Status>
  if (x.approval?.status === 'pending' && x.approval.version === x.version) return <Status tone="warn">awaiting {person(w, x.approval.approver)}</Status>
  if (x.approval && x.approval.version !== x.version) return <Status>changed since approval request</Status>
  return <Status>{x.approval?.status ?? 'draft'}</Status>
}

export function Messages({ app, w, mutate }: { app: D; w: D; mutate: PageProps['mutate'] }) {
  const list = w.messages.filter((m: D) => m.application === app.id)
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

export function Offers({ app, v, w, mutate }: { app: D; v?: D; w: D; mutate: PageProps['mutate'] }) {
  const list = w.offers.filter((o: D) => o.application === app.id)
  const hasDraft = list.some((o: D) => o.status === 'draft')
  return <section className="card">
    <h3>Offer</h3>
    {list.map((o: D) => <article key={o.id} className="card">
      <h4>{o.title} · {money(o.salary)} · starts {day(o.startDate)}{o.opening && ` · opening ${v?.openings?.find((x: D) => x.id === o.opening)?.code ?? ''}`} {o.status === 'draft' ? approvalState(o, w) : <Status tone={tone(o.status)}>{o.status}</Status>}</h4>
      {o.status === 'draft' && o.replaces && <p className="hint">Replacement offer. The current signed start date stays in the HR handoff until this offer is fully signed.</p>}
      {o.signature && o.signature.kind !== 'native' && <p className="hint"><strong>{o.signature.label[0].toUpperCase() + o.signature.label.slice(1)}.</strong> Signed original <a href={`/api/lodge/download/document/${o.signature.document}`}>on file</a> ({o.signature.method === 'hris' ? 'signed in the HR system' : o.signature.method === 'paper' ? 'signed on paper' : 'signed in another tool'}), SHA-256 {o.signature.sha256.slice(0, 12)}…, attested by {person(w, o.signature.attestedBy)}{o.signature.differences ? `; differences: ${o.signature.differences}` : '; no differences named'}.</p>}
      {o.rangeWarning && <p className="warn">{o.rangeWarning}.</p>}
      {o.conditional && <p className="hint">Conditional offer: any background check comes after it.</p>}
      {o.terms && <p className="pre">{o.terms}</p>}
      <OfferDocument offer={o} app={app} v={v} w={w} mutate={mutate} />
      <EsignPanel offer={o} app={app} w={w} mutate={mutate} />
      <p><a href={`/api/lodge/download/packet/${o.id}`}>Approval packet (JSON)</a>{o.status === 'accepted' && <> · <a href={`/api/lodge/download/handoff/${o.id}`}>HR handoff (JSON)</a></>}</p>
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
