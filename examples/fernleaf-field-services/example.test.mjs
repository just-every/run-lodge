import assert from 'node:assert/strict'
import test from 'node:test'
import { harness } from '../../tests/harness.mjs'
import profile from './profile.json' with { type: 'json' }

test('Fernleaf careers, crew preference and scorecard deadline', async t => {
  const h = await harness()
  t.after(() => h.close())
  const { command, send, state, owner } = h
  const { scorecardDueHours, ...business } = profile.business
  await command('business', business)
  await command('careers-brand', profile.careers)

  const ownerEmail = (await state()).actor.email
  const vacancy = await command('vacancy', { ...profile.vacancy, manager: ownerEmail })
  const rubric = await command('rubric', { id: vacancy.id, criteria: [profile.rubric] })
  await command('interview-plan', { id: vacancy.id, plan: [{ ...profile.interview, criteria: [rubric.rubrics.at(-1).criteria[0].id] }] })
  const configured = await command('field-schema', { id: vacancy.id, fields: [profile.crewField] })
  const [field] = configured.customSchema
  const { id: viewId, name, choice } = profile.teamView
  await command('hiring-view', { id: vacancy.id, views: [{ id: viewId, name, filters: [{ field: field.id, equals: choice }] }] })
  const approval = await command('request-vacancy-approval', { id: vacancy.id, approver: ownerEmail })
  await command('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Reviewed crew hiring terms' })
  const published = await command('publish', { id: vacancy.id })
  const jobPage = '/jobs/' + published.slug

  for (const path of ['/jobs', jobPage]) {
    const page = await send(path)
    assert.equal(page.status, 200)
    assert.ok(page.text.includes(business.name), 'careers page shows the employer name')
    assert.ok(page.text.includes(profile.careers.intro), 'careers page shows the employer wording')
  }
  const css = await send('/careers/brand.css')
  assert.equal(css.status, 200)
  assert.ok(css.text.includes(profile.careers.primaryColor))
  const form = await send(jobPage)
  assert.ok(form.text.includes(profile.vacancy.description))
  assert.ok(form.text.includes(`name="cf-${field.id}"`))
  assert.ok(profile.crewField.choices.every(value => form.text.includes(value)))

  for (const [name, email, crew] of [
    ['Sam Rivera', 'sam@fernleaf.example', choice],
    ['Jordan Lee', 'jordan@fernleaf.example', profile.crewField.choices[0]],
    ['Casey Chen', 'casey@fernleaf.example', ''],
  ]) {
    const data = new FormData()
    for (const [key, value] of Object.entries({ name, email, noticeVersion: '1', consent: 'yes', [`cf-${field.id}`]: crew })) {
      data.set(key, value)
    }
    const receipt = await send(jobPage, data)
    assert.equal(receipt.status, 200, 'the public application is accepted')
    assert.ok(receipt.text.includes(`<strong>${business.name}</strong>`), 'the receipt identifies Fernleaf without a logo')
  }

  const workspace = await state()
  const candidate = workspace.candidates.find(row => row.email === 'sam@fernleaf.example')
  assert.ok(candidate, 'the workspace lists the applicant')
  const application = workspace.applications.find(row => row.candidate === candidate.id && row.vacancy === vacancy.id)
  assert.equal(application.customValues[field.id], choice)
  const view = await send(`/api/lodge/views/${vacancy.id}/${viewId}`, undefined, owner)
  assert.equal(view.status, 200)
  assert.deepEqual(view.value.applications.map(row => row.id), [application.id])
  const search = await send('/api/lodge/search?q=' + encodeURIComponent(choice), undefined, owner)
  assert.equal(search.status, 200)
  assert.deepEqual(search.value.results.filter(row => row.kind === 'candidate').map(row => row.id), [candidate.id])
  const history = await send('/api/lodge/download/vacancy/' + vacancy.id, undefined, owner)
  assert.equal(history.status, 200)
  assert.equal(history.value.vacancy.customSchema.find(row => row.id === field.id).name, profile.crewField.name)
  assert.equal(history.value.applications.find(row => row.id === application.id).customValues[field.id], choice)

  const start = new Date(Date.now() + 86_400_000).toISOString()
  const interview = await command('interview', { application: application.id, planItem: published.plan[0].id, participants: [ownerEmail], slots: [start] })
  await command('schedule', { interview: interview.id, slot: 0 })
  const report = async () => {
    const response = await send('/api/lodge/reports/interviewers', undefined, owner)
    assert.equal(response.status, 200)
    return response.value
  }
  assert.equal((await report()).dueHours, 24)
  await command('business', profile.business)
  const updated = await report()
  assert.equal(updated.dueHours, scorecardDueHours)
  const item = updated.rows.flatMap(row => row.items).find(row => row.interview === interview.id)
  assert.equal(item.dueAt, new Date(Date.parse(start) + profile.interview.durationMinutes * 60_000 + scorecardDueHours * 3_600_000).toISOString())
})
