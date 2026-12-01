import { useState } from 'react'
import type { PageProps } from './app'
import { Field, Form, memberOptions, type D } from './shared'

export function SandboxFollowUp({ box, w, mutate }: { box: D } & Pick<PageProps, 'w' | 'mutate'>) {
  const rule = box.config.stageFollowUp
  const questions = w.questions.filter((q: D) => q.versions.at(-1).objective && box.config.questions.some((x: D) => x.question === q.id))
  const [question, setQuestion] = useState(questions.some((q: D) => q.id === rule?.question) ? rule.question : '')
  const selected = questions.find((q: D) => q.id === question)?.versions.at(-1)
  const when = rule?.question === question ? rule.when : {}
  const stages = box.config.stages.map((s: D) => ({ value: s.id, label: s.name }))
  const owners = memberOptions(w.members.filter((m: D) => !m.agent && (m.owner || m.roles.includes('admin') || m.roles.includes('manager'))))
  const edit = (input: D) => mutate('sandbox-edit', { id: box.id, edits: [{ op: 'stage-follow-up', input }] })
  return <section aria-label="Sandbox stage follow-up"><h3>Stage follow-up task</h3>
    <p>Assign an internal follow-up when an application moves into a stage and its screening answer matches.</p>
    {!w.canAuthorRules || w.actor.agent ? <p>A hiring admin can change the follow-up rule.</p> : <>
      {questions.length ? <Form label="Save trial follow-up" onSubmit={x => edit({ stage: x.stage, question: x.question, owner: x.owner, note: x.note, dueDays: x.dueDays,
        when: { equals: selected?.type === 'yes-no' ? x.equals : selected?.options.filter((_: string, index: number) => x[`option-${index}`]), min: x.min, below: x.below, onOrAfter: x.onOrAfter, onOrBefore: x.onOrBefore } })}>
        <Field label="Trigger stage" name="stage" options={stages} defaultValue={rule?.stage} />
        <label>Follow-up screening question<select name="question" value={question} required onChange={e => setQuestion(e.target.value)}>
          <option value="">Choose…</option>{questions.map((q: D) => <option key={q.id} value={q.id}>{q.versions.at(-1).text}</option>)}
        </select></label>
        {selected && <div className="wide" key={question}>
          {selected.type === 'yes-no' && <Field label="Answer that triggers the task" name="equals" defaultValue={when.equals?.[0]} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />}
          {selected.options.length > 0 && <fieldset><legend>Answers that trigger the task</legend>{selected.options.map((option: string, index: number) => <label className="check" key={option}><input type="checkbox" name={`option-${index}`} defaultChecked={when.equals?.includes(option)} /> {option}</label>)}</fieldset>}
          {selected.type === 'number' && <><Field label="At least" name="min" defaultValue={when.min} required={false} /><Field label="Below" name="below" defaultValue={when.below} required={false} /></>}
          {selected.type === 'date' && <><Field label="On or after" name="onOrAfter" type="date" defaultValue={when.onOrAfter} required={false} /><Field label="On or before" name="onOrBefore" type="date" defaultValue={when.onOrBefore} required={false} /></>}
        </div>}
        <Field label="Follow-up assignee" name="owner" options={owners} defaultValue={rule?.owner} hint="Choose a person who manages this vacancy." />
        <Field label="Follow-up due in calendar days" name="dueDays" type="number" defaultValue={rule?.dueDays ?? 0} />
        <Field label="Follow-up task note" name="note" type="textarea" wide defaultValue={rule?.note} />
      </Form> : <p>Attach an objective screening question in the trial configuration to add a follow-up rule.</p>}
      {rule && <Form label="Remove trial follow-up" compact onSubmit={() => edit({ enabled: false })} />}
    </>}
  </section>
}
