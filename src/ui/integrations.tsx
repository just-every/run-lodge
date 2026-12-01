import { useEffect, useState } from 'react'
import { call, Check, Field, Form, Table, type D } from './shared'

const attemptStatus: Record<string, string> = { queued: 'Queued', sending: 'Sending', accepted: 'Accepted by endpoint', failed: 'Failed', uncertain: 'Outcome uncertain', withheld: 'Withheld' }

/** A small Settings form using the existing workspace controls. */
export function Integrations() {
  const [view, setView] = useState<D>(), [issued, setIssued] = useState<D>(), [error, setError] = useState('')
  async function reload() { setView(await call('integrations')) }
  useEffect(() => { reload().catch(e => setError(e.message)); return () => { setIssued(undefined) } }, [])
  const manage = async (path: string, input: D) => {
    setIssued(undefined)
    const result = await call('integrations' + path, input)
    setIssued(result); await reload()
  }
  return <section className="card" aria-label="Application integrations">
    <h2>Application integrations</h2>
    <p>Read-only access to selected jobs, bounded by your current hiring permissions and authorizing sign-in. App credentials never approve, change records or read protected material.</p>
    {error && <p role="alert">{error}</p>}
    {view && <>
      <Form label="Create app credential" onSubmit={x => manage('', { name: x.name, jobs: [x.job], fields: ['identity', 'contact'].filter(f => x[f]) })}>
        <Field label="Integration name" name="name" />
        <Field label="Integration job" name="job" options={view.jobs.map((j: D) => ({ value: j.id, label: j.title }))} />
        <Check label="Allow candidate names" name="identity" />
        <Check label="Allow current contact details" name="contact" />
      </Form>
      {issued?.token && <section aria-label="New app credential"><h3>Save this credential now</h3><p>Shown once. Keep it in your application’s private configuration.</p><label>App credential<input readOnly type="password" autoComplete="off" value={issued.token} onFocus={e => e.currentTarget.select()} /></label><button onClick={() => setIssued(undefined)}>Dismiss credential</button></section>}
      <h3>Your integrations</h3>
      {!view.credentials.length && <p>No app credentials created.</p>}
      {view.credentials.map((credential: D) => <section key={credential.id} aria-label={'Integration ' + credential.name}>
        <h4>{credential.name}</h4>
        <p>{credential.revokedAt ? 'Revoked' : 'Authorized'} · Jobs: {credential.jobs.map((id: string) => view.jobs.find((j: D) => j.id === id)?.title ?? 'Unavailable job').join(', ')} · Fields: application summary{credential.fields.map((f: string) => ', ' + f).join('')}</p>
        {!credential.revokedAt && <><Form label={'Rotate ' + credential.name} onSubmit={() => manage('/' + credential.id + '/rotate', { revision: credential.revision })} /><Form label={'Revoke ' + credential.name} onSubmit={() => manage('/' + credential.id + '/revoke', { revision: credential.revision })} /></>}
      </section>)}
      <section aria-label="Stage-change webhooks">
        <h3>Stage-change webhooks</h3>
        <p>Send signed stage changes for selected jobs to an endpoint you approve. Approval lasts as long as your authorizing sign-in and hiring access.</p>
        <Form label="Approve and subscribe" reset onSubmit={(x, form) => manage('/webhooks', {
          name: x.name, endpoint: x.endpoint, jobs: new FormData(form).getAll('webhookJobs'), approved: x.approved,
        })}>
          <Field label="Webhook name" name="name" />
          <Field label="HTTPS endpoint" name="endpoint" type="url" wide />
          <fieldset className="wide">
            <legend>Webhook jobs</legend>
            {view.jobs.filter((job: D) => !job.imported).map((job: D) => <label className="check" key={job.id}>
              <input type="checkbox" name="webhookJobs" value={job.id} /> {job.title}
            </label>)}
          </fieldset>
          <Check label="I approve sending stage changes for these jobs to this endpoint" name="approved" />
        </Form>
        {issued?.secret && <section aria-label="New webhook signing secret">
          <h4>Save this signing secret now</h4>
          <p>Shown once. Store it privately in your webhook receiver.</p>
          <label>Webhook signing secret<input readOnly type="password" autoComplete="off" value={issued.secret} onFocus={e => e.currentTarget.select()} /></label>
          <button onClick={() => setIssued(undefined)}>Dismiss secret</button>
        </section>}
        {!view.webhooks.length && <p>No stage-change webhooks subscribed.</p>}
        {view.webhooks.map((webhook: D) => <section key={webhook.id} aria-label={'Webhook ' + webhook.name}>
          <h4>{webhook.name}</h4>
          <p>{webhook.revokedAt ? 'Revoked' : webhook.active ? webhook.host : 'Inactive · Approve a new webhook to resume delivery'} · Jobs {webhook.jobs.map((id: string) => view.jobs.find((job: D) => job.id === id)?.title ?? 'Unavailable job').join(', ')}</p>
          {!webhook.revokedAt && <Form label={'Revoke webhook ' + webhook.name} onSubmit={() => manage('/webhooks/' + webhook.id + '/revoke', {})} />}
          {webhook.deliveries.length ? webhook.deliveries.map((delivery: D) => {
            const job = view.jobs.find((job: D) => job.id === delivery.job)
            const stage = (id: string) => job?.stages.find((stage: D) => stage.id === id)?.name ?? id
            return <details key={delivery.id}>
              <summary>{job?.title} · {stage(delivery.from)} → {stage(delivery.to)} · {attemptStatus[delivery.status]}</summary>
              <p style={{ overflowWrap: 'anywhere' }}>Event ID {delivery.event}</p>
              <Table heads={['Attempt', 'Time (UTC)', 'Outcome']}>
                {delivery.attempts.map((attempt: D, index: number) => <tr key={attempt.id}>
                  <td>{index + 1}</td>
                  <td>{(attempt.finishedAt ?? attempt.startedAt ?? attempt.queuedAt).replace('T', ' ').replace(/\.\d+Z$/, '')}</td>
                  <td>{attemptStatus[attempt.status]}{attempt.httpStatus ? ' · HTTP ' + attempt.httpStatus : ''}{attempt.message ? ' · ' + attempt.message : ''}</td>
                </tr>)}
              </Table>
              {webhook.active && !['queued', 'sending'].includes(delivery.status) && <Form label="Replay event"
                onSubmit={() => manage('/webhooks/' + webhook.id + '/events/' + delivery.event + '/replay', {})} />}
            </details>
          }) : <p>No delivery attempts yet.</p>}
        </section>)}
        {!!view.webhooks.length && <button onClick={() => reload().then(() => setError('')).catch(e => setError(e.message))}>Refresh delivery history</button>}
      </section>
    </>}
  </section>
}
