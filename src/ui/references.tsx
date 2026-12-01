import { useState } from 'react'
import type { PageProps } from './app'
import { when } from './format'
import { Check, Field, Form, memberOptions, type D } from './shared'

function ReferenceLink({ application, referee, mutate }: { application: string; referee: D; mutate: PageProps['mutate'] }) {
  const [link, setLink] = useState(''), [copied, setCopied] = useState(false)
  return <>
    <Form compact label={referee.expiresAt ? 'Replace private link' : 'Create private link'} onSubmit={async values => {
      const { path } = await mutate('reference-link', { application, referee: referee.id, days: values.days })
      setLink(new URL(path, location.origin).href)
      setCopied(false)
    }}>
      <Field label="Link lifetime in days" name="days" type="number" defaultValue="7" hint={referee.expiresAt ? 'Replacing the link revokes the previous one.' : 'Choose 1 to 30 days.'} />
    </Form>
    {link && <>
      <label>Private link for {referee.name}<input type="url" value={link} readOnly onFocus={event => event.currentTarget.select()} /></label>
      {navigator.clipboard && <button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}>Copy private link</button>}
      {copied && <p role="status">Link copied.</p>}
    </>}
  </>
}

function OnlineReferences({ app, w, mutate }: { app: D; w: D; mutate: PageProps['mutate'] }) {
  const request = w.references.requests.find((r: D) => r.application === app.id)
  const available = w.references.onlineAvailable.includes(app.id)
  const records = w.references.records.filter((r: D) => r.application === app.id && r.versions[0]?.method === 'online-submission')
  if (!request && !available && !records.length) return null
  return <section aria-label="Online references">
    <h3>Online references</h3>
    {available && !request && <Form compact label="Request references" onSubmit={() => mutate('reference-request', { application: app.id, stage: app.stage })}>
      <p>Ask the candidate to nominate consenting referees in their account.</p>
    </Form>}
    {request && <>
      <p>Requested {when(request.requestedAt)} · Questionnaire version {request.questionnaireVersion}</p>
      {request.open && <p>Share each private link directly with the named referee at the email address the candidate supplied.</p>}
      {!request.referees.length && <p>Waiting for the candidate to nominate referees.</p>}
      {request.referees.map((referee: D) => <section key={referee.id}>
        <h4>{referee.name}</h4>
        <p>{referee.email} · {referee.relationship}</p>
        <p>{referee.submitted ? 'Submitted' : referee.needsNewLink ? 'Previous link is no longer active' : referee.expiresAt ? (Date.parse(referee.expiresAt) <= Date.now() ? 'Link expired ' : 'Link expires ') + when(referee.expiresAt) : 'No link created'}</p>
        {request.open && !referee.submitted && <ReferenceLink application={app.id} referee={referee} mutate={mutate} />}
      </section>)}
    </>}
    {records.map((record: D) => {
      const response = record.versions[0]
      return <details key={record.id}>
        <summary>{response.referee.name} · Online response</summary>
        <p>{response.referee.email} · {response.referee.relationship}</p>
        <p>Questionnaire version {response.questionnaireVersion} · Received {when(response.at)}</p>
        <dl>{response.answers.map((answer: D) => <div key={answer.question}><dt>{answer.text}</dt><dd>{answer.answer}</dd></div>)}</dl>
      </details>
    })}
  </section>
}

/** Phone reference recording stays beside the application and never advances it. */
export function References({ app, w, mutate }: { app: D; w: D; mutate: PageProps['mutate'] }) {
  const view = w.references
  const editable = view?.editable.includes(app.id)
  const manages = w.vacancies.find((v: D) => v.id === app.vacancy)?.manages
  const questionnaire = view?.questionnaires.find((q: D) => q.application === app.id)
  const current = questionnaire?.versions.at(-1)
  const tasks = (view?.tasks ?? []).filter((t: D) => t.application === app.id)
  return <>
  {(editable || questionnaire) && <section aria-label="Phone references">
    <h3>Phone references</h3>
    <p>Manually recorded calls. Lodge does not contact referees or verify consent. References never change the application stage.</p>
    {editable && app.status === 'active' && <>
      <p><a href={'/app?settings=references&application=' + app.id}>Reference settings</a></p>
      {questionnaire && <details><summary>New call task</summary><Form label="Create call-references task" reset onSubmit={x => mutate('task', { application: app.id, kind: 'task', purpose: 'call-references', note: x.note, due: x.due, owner: x.owner })}>
        <Field label="Call task note" name="note" />
        <Field label="Call due date" name="due" type="date" />
        <Field label="Assigned caller" name="owner" options={memberOptions(w.members)} defaultValue={w.actor.email} />
      </Form></details>}
    </>}
    {questionnaire && <>
      <p>Questionnaire version {current.version}</p>
      {tasks.map((task: D) => {
        const record = view.records.find((r: D) => r.task === task.id), latest = record?.versions.at(-1)
        return <section key={task.id} aria-label={'Reference call: ' + task.note}>
          <h4>{task.note}</h4><p>{task.status} · {task.owner}</p>
          {manages && task.owner === w.actor.email && task.status !== 'cancelled' && app.status === 'active' && <details><summary>{latest ? 'Record corrected answers' : 'Record call answers'}</summary>
            <Form key={(record?.versions.length ?? 0) + ':' + current.version} label="Save manually recorded answers" onSubmit={x => mutate('reference-record', { task: task.id, version: record?.versions.length ?? 0, questionnaireVersion: current.version, refereeName: x.refereeName, relationship: x.relationship, source: x.source, consent: x.consent, consentConfirmed: x.consentConfirmed, answers: Object.fromEntries(current.questions.map((q: D) => [q.id, x[q.id]])) })}>
              <Field label="Referee name" name="refereeName" defaultValue={latest?.referee.name} />
              <Field label="Referee relationship" name="relationship" defaultValue={latest?.referee.relationship} />
              <Field label="Call source evidence" name="source" type="textarea" defaultValue={latest?.source} />
              <Field label="Recorded consent evidence" name="consent" type="textarea" defaultValue={latest?.consent} />
              <Check label="I recorded the referee's consent to this reference" name="consentConfirmed" />
              {current.questions.map((q: D) => <Field key={q.id} label={q.text} name={q.id} type="textarea" />)}
            </Form>
          </details>}
          {record?.versions.map((version: D) => <details key={version.version} open={version.version === record.versions.length}><summary>Manually recorded · answer version {version.version}</summary>
            <p>{version.referee.name} · {version.referee.relationship}</p><p>Questionnaire version {version.questionnaireVersion} · {version.by} · {version.at}</p>
            <p>Source: {version.source}</p><p>Consent recorded: {version.consent}</p>
            <dl>{version.answers.map((answer: D) => <div key={answer.question}><dt>{answer.text}</dt><dd>{answer.answer}</dd></div>)}</dl>
          </details>)}
        </section>
      })}
      <details><summary>Earlier questionnaires</summary>{questionnaire.versions.map((q: D) => <section key={q.version}><h4>Version {q.version}</h4><p>{q.by} · {q.at} · readers: {q.roles.join(', ')}</p><ul>{q.questions.map((question: D) => <li key={question.id}>{question.text}</li>)}</ul></section>)}</details>
      {w.vacancies.find((v: D) => v.id === app.vacancy)?.permissions.includes('export') && <p><a href={'/api/lodge/download/references/' + app.id}>Export authorized references</a></p>}
    </>}
  </section>}
  {view && <OnlineReferences key={app.id} app={app} w={w} mutate={mutate} />}
  </>
}

/** Employer questionnaire versions and reader roles are configured under Settings. */
export function ReferenceSettings({ w, mutate, nav }: PageProps) {
  const apps = w.applications.filter((app: D) => app.status === 'active' && w.references?.editable.includes(app.id))
  const [selected, setSelected] = useState(nav.app ?? apps[0]?.id ?? '')
  const app = apps.find((a: D) => a.id === selected) ?? apps[0]
  const config = w.references?.configurations.find((q: D) => q.application === app?.id)
  const current = config?.versions.at(-1)
  return <section className="card" aria-label="Reference settings">
    <h1>Settings</h1><h2>References</h2>
    {app ? <>
      <label>Application<select value={app.id} onChange={e => setSelected(e.target.value)}>{apps.map((a: D) => <option key={a.id} value={a.id}>{w.candidates.find((c: D) => c.id === a.candidate)?.name ?? a.candidateName} · {w.vacancies.find((v: D) => v.id === a.vacancy)?.title}</option>)}</select></label>
      <h3>Questionnaire and readers</h3>
        <Form key={app.id + ":" + (current?.version ?? 0)} label="Save reference questionnaire" onSubmit={x => mutate('reference-questionnaire', { application: app.id, version: current?.version ?? 0, questions: x.questions.split('\n').map((q: string) => q.trim()).filter(Boolean), roles: ['owner', 'admin', 'manager', 'interviewer'].filter(role => x[role]) })}>
          <Field label="Reference questions, one per line" name="questions" type="textarea" defaultValue={current?.questions.map((q: D) => q.text).join('\n') ?? ''} />
          <p>Readers also need current application access and contact permission.</p>
          {['owner', 'admin', 'manager', 'interviewer'].map(role => <Check key={role} label={'Allow ' + role + ' readers'} name={role} defaultChecked={current ? current.roles.includes(role) : role !== 'interviewer'} />)}
        </Form>

      {current && <p>Questionnaire version {current.version}</p>}
      <p><a href={'/app?application=' + app.id}>Back to application</a></p>
    </> : <p>No active applications are available for reference configuration.</p>}
  </section>
}
