import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { harness } from '../../tests/harness.mjs'

const profile = JSON.parse(await readFile(new URL('./profile.json', import.meta.url), 'utf8'))

test('Juniper Legal runs a branded Toronto hiring workflow through the native doors', async t => {
  const h = await harness()
  t.after(() => h.close())
  const { command, send, state, owner } = h
  const jobs = '/jobs'
  assert.match((await send(jobs)).text, /<title>Open roles · Lodge<\/title>/)

  await command('business', profile.business)
  const { vacancyPayCurrency, scorecardDueHours, ...ordinaryBusinessEdit } = profile.business
  await command('business', ordinaryBusinessEdit)
  const settings = (await state()).business
  assert.equal(settings.vacancyPayCurrency, vacancyPayCurrency)
  assert.equal(settings.scorecardDueHours, scorecardDueHours)
  await command('careers-brand', profile.careersBrand)

  const department = await command('department', profile.department)
  const vacancy = await command('vacancy', { ...profile.vacancy, departmentId: department.id })
  const listed = (await state()).vacancies.find(v => v.id === vacancy.id)
  assert.equal(listed.department, department.name)
  const query = new URLSearchParams({ q: department.name })
  const search = await send('/api/lodge/search?' + query, undefined, owner)
  assert.equal(search.status, 200)
  assert.deepEqual(search.value.results, [
    { kind: 'vacancy', id: vacancy.id, label: vacancy.title, fields: ['department'] },
  ])

  const job = await command('rubric', { id: vacancy.id, criteria: [profile.rubric] })
  const [criterion] = job.rubrics.at(-1).criteria
  await command('interview-plan', { id: job.id, plan: [{ ...profile.interview, criteria: [criterion.id] }] })
  const approval = await command('request-vacancy-approval', { id: job.id, approver: (await state()).actor.email })
  await command('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Reviewed the exact Toronto role and CAD range.' })
  const published = await command('publish', { id: job.id })

  const url = jobs + '/' + published.slug
  const publicList = await send(jobs + '?department=' + department.id + '&' + query)
  assert.equal(publicList.status, 200)
  assert.match(publicList.text, /<title>Open roles · Juniper Legal<\/title>/)
  assert.ok(publicList.text.includes(profile.careersBrand.intro))
  assert.ok(publicList.text.includes('href="' + url + '"'))
  assert.doesNotMatch(publicList.text, /class="rer-brand"/)
  const css = await send('/careers/brand.css')
  assert.equal(css.status, 200)
  assert.ok(css.text.includes(profile.careersBrand.primaryColor))
  const applicationPage = await send(url)
  assert.equal(applicationPage.status, 200)
  assert.match(applicationPage.text, /<title>Employment Law Associate · Juniper Legal<\/title>/)
  assert.match(applicationPage.text, /CAD 125,000–CAD 150,000 a year/)
  assert.ok(applicationPage.text.includes(profile.business.privacyNotice))

  const form = new FormData()
  form.set('name', 'Morgan Ellis')
  form.set('email', 'morgan-ellis@example.test')
  form.set('noticeVersion', '1')
  form.set('consent', 'yes')
  form.set('resume', new File(['Morgan Ellis\nEmployment litigation and workplace investigations.'], 'resume.txt', { type: 'text/plain' }))
  const receipt = await send(url, form)
  assert.equal(receipt.status, 200)
  assert.match(receipt.text, / · Juniper Legal<\/title>/)
  assert.doesNotMatch(receipt.text, /class="rer-brand"/)

  const workspace = await state()
  const candidate = workspace.candidates.find(c => c.email === 'morgan-ellis@example.test')
  const application = workspace.applications.find(a => a.candidate === candidate.id)
  const publishedJob = workspace.vacancies.find(v => v.id === job.id)
  const start = new Date(Date.now() - 36 * 3600000).toISOString()
  const interview = await command('interview', { application: application.id, planItem: publishedJob.plan[0].id, participants: [workspace.actor.email], slots: [start] })
  await command('schedule', { interview: interview.id, slot: 0 })

  const report = await send('/api/lodge/reports/interviewers', undefined, owner)
  assert.equal(report.status, 200)
  assert.equal(report.value.dueHours, 48)
  const item = report.value.rows.flatMap(row => row.items).find(item => item.interview === interview.id)
  assert.equal(item.dueAt, new Date(Date.parse(start) + (48 * 60 + profile.interview.durationMinutes) * 60000).toISOString())
  assert.equal(item.status, 'pending', 'a scorecard 36 hours after the interview is still due under the 48-hour policy')

  const history = await send('/api/lodge/download/vacancy/' + job.id, undefined, owner)
  assert.equal(history.status, 200)
  assert.equal(history.value.vacancy.departmentId, department.id)
  assert.equal(history.value.vacancy.department, department.name)
  assert.deepEqual(history.value.vacancy.compensation, profile.vacancy.compensation)
})
