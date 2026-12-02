import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harness } from './harness.mjs'

test('Company first run opens an employer careers page and a private, reviewable workspace', async t => {
  const company = {
    name: 'Northline Fixture Works', timeZone: 'America/Vancouver', currency: 'CAD',
    about: 'We build & repair lighting fixtures.', website: 'https://northline.example',
    people: [{ name: 'Morgan Vale', email: 'morgan@northline.example', roles: ['admin'] }],
    vacancies: [{ name: 'Bench Technician', location: 'Vancouver, BC', headcount: 1, status: 'open',
      compensation: { currency: 'CAD', min: 5600000, max: 6800000, period: 'year' } }],
  }
  const h = await harness({ bindings: { TEST_FIRST_RUN: JSON.stringify(company) } })
  t.after(() => h.close())
  const pages = await Promise.all([h.send('/jobs'), h.send('/jobs')])
  for (const page of pages) {
    assert.equal(page.status, 200)
    assert.match(page.text, /Open roles at Northline Fixture Works/)
    assert.match(page.text, /We build &amp; repair lighting fixtures\./)
    assert.match(page.text, /href="https:\/\/northline\.example\/">Employer website/)
    assert.match(page.text, /There are no open roles right now/)
    assert.doesNotMatch(page.text, /Bench Technician|owner@example\.test|Morgan Vale/)
  }
  assert.equal((await h.send('/setup', undefined, h.owner)).headers.get('location'), '/app')
  assert.equal((await h.send('/api/lodge/state')).status, 401)
  const first = await h.state()
  assert.equal(first.business.timeZone, company.timeZone)
  assert.equal(first.business.currency, company.currency)
  assert.equal(first.business.retentionDays, null)
  assert.deepEqual(first.business.notices, [])
  assert.deepEqual(first.members.map(m => m.name), ['Olive Owner'])
  assert.deepEqual(first.vacancies.map(v => [v.title, v.status]), [['Bench Technician', 'draft']])
  assert.deepEqual(first.approvals, [])
  assert.deepEqual(first.applications, [])
  assert.deepEqual(first.audit.filter(e => e.actor === 'installer').map(e => e.action).sort(),
    ['business-created', 'careers-brand-updated', 'vacancy-created'])

  const draft = first.vacancies[0]
  assert.deepEqual(draft.compensation, company.vacancies[0].compensation)
  await h.command('rubric', { id: draft.id, criteria: [{ name: 'Diagnosis', description: 'Explains a repair from fault to test.' }] })
  await h.command('interview-plan', { id: draft.id, plan: [{ name: 'Repair review', stageName: 'Interview' }] })
  const approval = await h.command('request-vacancy-approval', { id: draft.id, approver: first.actor.email })
  await h.command('decide-approval', { id: approval.id, decision: 'approved', reason: 'Reviewed headcount and terms', version: approval.version })
  const blocked = await h.command('publish', { id: draft.id }, h.owner, 409)
  assert.match(blocked.error, /applicant privacy notice, accommodation contact, applicant data retention period/)

  await h.command('business', { ...first.business, name: 'Northline Lighting', privacyNotice: 'We keep applications for 120 days.',
    accommodationContact: 'access@northline.example', retentionDays: 120 })
  await h.command('careers-brand', { ...first.careers.brand, intro: 'Repairable lighting from Vancouver.', website: '' })
  const open = await h.command('publish', { id: draft.id })
  const listing = await h.send('/jobs/' + open.slug)
  assert.equal(listing.status, 200)
  assert.match(listing.text, /We keep applications for 120 days\./)
  assert.match(listing.text, /access@northline\.example/)
  const application = new FormData()
  application.set('name', 'Taylor Quinn')
  application.set('email', 'taylor@example.test')
  application.set('noticeVersion', '1')
  application.set('consent', 'yes')
  const receipt = await h.send('/jobs/' + open.slug, application)
  assert.equal(receipt.status, 200)
  assert.match(receipt.text, /Application received/)
  assert.equal((await h.state()).applications.length, 1)

  const records = () => h.db.prepare('SELECT kind,id,revision,value FROM l_records ORDER BY kind,id').all()
  const saved = (await records()).results
  await h.restart({ bindings: { TEST_FIRST_RUN: JSON.stringify({ ...company, about: 'A later setup answer.' }) } })
  const later = await h.send('/jobs')
  assert.match(later.text, /Open roles at Northline Lighting/)
  assert.match(later.text, /Repairable lighting from Vancouver\./)
  assert.match(later.text, /Bench Technician/)
  assert.doesNotMatch(later.text, /A later setup answer|northline\.example/)
  assert.deepEqual((await records()).results, saved)
})

test('Company vacancy pay preserves the value of a currency with no fractional units', async t => {
  const company = {
    name: 'Northline Japan', timeZone: 'Asia/Tokyo', currency: 'JPY',
    vacancies: [{ name: 'Bench Technician', location: 'Tokyo', headcount: 1,
      compensation: { currency: 'JPY', min: 3600000, max: 4200000, period: 'year' } }],
  }
  const h = await harness({ bindings: {
    TEST_FIRST_RUN: JSON.stringify(company),
    APPLICANT_PRIVACY_NOTICE: 'We keep applications for 120 days.',
    ACCOMMODATION_CONTACT: 'access@northline.example',
    APPLICANT_RETENTION_DAYS: '120',
  } })
  t.after(() => h.close())
  const state = await h.state()
  const [draft] = state.vacancies
  assert.deepEqual(draft.compensation, { currency: 'JPY', min: 360000000, max: 420000000, period: 'year' })
  await h.command('rubric', { id: draft.id, criteria: [{ name: 'Diagnosis', description: 'Explains a repair from fault to test.' }] })
  await h.command('interview-plan', { id: draft.id, plan: [{ name: 'Repair review', stageName: 'Interview' }] })
  const approval = await h.command('request-vacancy-approval', { id: draft.id, approver: state.actor.email })
  await h.command('decide-approval', { id: approval.id, decision: 'approved', reason: 'Reviewed pay range', version: approval.version })
  const open = await h.command('publish', { id: draft.id })
  const listing = await h.send('/jobs/' + open.slug)
  assert.equal(listing.status, 200)
  assert.match(listing.text, /JPY[\s\u00a0]3,600,000–JPY[\s\u00a0]4,200,000/)
})
