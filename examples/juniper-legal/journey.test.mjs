import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { harness } from '../../tests/harness.mjs'
import policy from '../../scripts/installer/portability-policy.mjs'

const profile = JSON.parse(await readFile(new URL('./profile.json', import.meta.url), 'utf8'))

test('Juniper Legal runs a branded Toronto hiring workflow through the native doors', async t => {
  const h = await harness()
  let sourceClosed = false
  t.after(() => sourceClosed ? undefined : h.close())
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
  const office = await command('office', profile.office)
  const vacancy = await command('vacancy', {
    ...profile.vacancy, departmentId: department.id, officeId: office.id,
    compensation: { ...profile.vacancy.compensation, currency: 'USD' },
  })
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
  const approve = async () => {
    const approval = await command('request-vacancy-approval', { id: job.id, approver: (await state()).actor.email })
    await command('decide-approval', { id: approval.id, version: approval.version, decision: 'approved', reason: 'Reviewed the exact Toronto role and pay range.' })
  }
  await approve()
  const wrongCurrency = await send('/api/lodge/command/publish', { id: job.id }, owner)
  assert.equal(wrongCurrency.status, 409)
  assert.match(wrongCurrency.value.error, /must use CAD/)
  const draft = (await state()).vacancies.find(v => v.id === job.id)
  await command('vacancy', { ...draft, compensation: profile.vacancy.compensation })
  const staleApproval = await send('/api/lodge/command/publish', { id: job.id }, owner)
  assert.equal(staleApproval.status, 409)
  assert.match(staleApproval.value.error, /current approval/)
  await approve()
  const published = await command('publish', { id: job.id })
  const currencySwitch = await send('/api/lodge/command/business', { ...profile.business, vacancyPayCurrency: 'USD' }, owner)
  assert.equal(currencySwitch.status, 409)
  assert.match(currencySwitch.value.error, /Unpublish open vacancies/)

  const url = jobs + '/' + published.slug
  const publicList = await send(jobs + '?' + new URLSearchParams({ department: department.id, office: office.id, q: department.name }))
  assert.equal(publicList.status, 200)
  assert.match(publicList.text, /<title>Open roles · Juniper Legal<\/title>/)
  assert.match(publicList.text, /<header class="employer-brand"><strong>Juniper Legal<\/strong>/)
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
  await command('job-board', { token: 'juniper-local-board', allowedOrigins: ['https://juniper.example.test'] })
  const embed = await send('/embed/jobs/' + published.slug)
  assert.equal(embed.status, 200)
  assert.match(embed.text, /<title>Employment Law Associate · Juniper Legal<\/title>/)
  assert.match(embed.text, /CAD 125,000–CAD 150,000 a year/)
  const board = await send('/api/board/v1/juniper-local-board/jobs/' + job.id)
  assert.equal(board.status, 200)
  assert.deepEqual(board.value.pay, [{ location: office.name, ...profile.vacancy.compensation, minorUnits: 2 }])

  const postJob = await command('job-post', { vacancy: job.id, title: job.title, description: profile.vacancy.description, locations: [office.id], destinations: ['careers'] })
  const post = postJob.posts.at(-1)
  await command('post-status', { vacancy: job.id, post: post.id, status: 'live' })
  const listing = (await state()).vacancies.find(v => v.id === job.id).jobPostingSettings[0]
  await command('review-job-posting', { vacancy: job.id, post: post.id, source: listing.source, reviewed: true, metadata: {
    employerName: profile.business.name, employerUrl: 'https://juniper.example.test/', datePosted: '2026-01-01', validThrough: '2099-12-31',
    employmentType: 'full-time', addresses: [{ officeId: office.id, streetAddress: '100 Example Street', addressLocality: 'Toronto', addressRegion: 'ON', postalCode: 'M5H 2N2', addressCountry: 'CA' }],
  } })
  const postPage = await send(jobs + '/' + post.slug)
  const markup = postPage.text.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1]
  assert.ok(markup)
  assert.deepEqual(JSON.parse(markup).baseSalary, {
    '@type': 'MonetaryAmount', currency: 'CAD',
    value: { '@type': 'QuantitativeValue', minValue: 125000, maxValue: 150000, unitText: 'YEAR' },
  })

  const form = new FormData()
  form.set('name', 'Morgan Ellis')
  form.set('email', 'morgan-ellis@example.test')
  form.set('noticeVersion', '1')
  form.set('consent', 'yes')
  form.set('resume', new File(['Morgan Ellis\nEmployment litigation and workplace investigations.'], 'resume.txt', { type: 'text/plain' }))
  const receipt = await send(jobs + '/' + post.slug, form)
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
  assert.equal(history.value.vacancy.officeId, office.id)
  assert.deepEqual(history.value.vacancy.compensation, profile.vacancy.compensation)

  const source = await createPortability({ db: h.db, policy })
  const exportId = await source.exports.create()
  while ((await source.exports.advance(exportId, { maxParts: 16 })).phase === 'building') {}
  const archive = []
  for await (const record of readArchive(await source.exports.download(exportId))) archive.push(record)
  await h.close()
  sourceClosed = true

  const restored = await harness({ claim: false })
  t.after(() => restored.close())
  const freshCareers = await restored.send(jobs)
  assert.match(freshCareers.text, /<title>Open roles · Lodge<\/title>/)
  assert.ok(!freshCareers.text.includes(profile.business.name))
  const target = await createPortability({ db: restored.db, policy })
  const importId = await target.imports.create(archive[0])
  for (const part of archive.slice(1, -1)) await target.imports.uploadPart(importId, part.index, part)
  const { contentHash, archiveHash } = archive.at(-1)
  await target.imports.finalize(importId, { contentHash, archiveHash })
  const restoredOwner = await restored.signIn(workspace.actor.email)
  const restoredState = await restored.state(restoredOwner)
  assert.deepEqual(restoredState.business, workspace.business)
  assert.deepEqual(restoredState.careers.brand, workspace.careers.brand)
  assert.deepEqual(restoredState.departments.find(d => d.id === department.id), workspace.departments.find(d => d.id === department.id))
  assert.deepEqual(restoredState.offices.find(o => o.id === office.id), workspace.offices.find(o => o.id === office.id))
  for (const { row } of archive.slice(1, -1).flatMap(part => part.items).filter(item => item.kind === 'row' && item.table === 'l_records' &&
    ['business', 'careers-brand', 'department', 'office', 'vacancy'].includes(item.row.kind))) {
    const saved = await restored.db.prepare('SELECT value FROM l_records WHERE kind = ? AND id = ?').bind(row.kind, row.id).first()
    assert.deepEqual(JSON.parse(saved.value), JSON.parse(row.value), row.kind)
  }
  const restoredPost = await restored.send(jobs + '/' + post.slug)
  assert.equal(restoredPost.status, 200)
  assert.match(restoredPost.text, /<title>Employment Law Associate · Juniper Legal<\/title>/)
  assert.match(restoredPost.text, /CAD 125,000–CAD 150,000 a year/)
  assert.doesNotMatch(restoredPost.text, /application\/ld\+json/, 'restored markup still needs an explicit review')
})
