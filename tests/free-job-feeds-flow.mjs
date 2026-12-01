import assert from 'node:assert/strict'
import { DOMParser } from '@xmldom/xmldom'
import { BUSINESS } from './harness.mjs'
import { hiringScenario, RUBRIC } from './hiring-fixture.mjs'

const boards = ['linkedin', 'indeed']
const value = (element, tag) => element.getElementsByTagName(tag).item(0)?.textContent

export async function checkFreeJobFeeds(t) {
  const { approve, cmd, ivy, manager, origin, send, state } = await hiringScenario(t)
  await cmd('business', { ...BUSINESS, name: 'Example & Builders' })
  const denver = await cmd('office', { name: 'Denver, CO' })
  const aurora = await cmd('office', { name: 'Aurora, CO' })
  const hourly = (min, max) => ({ currency: 'USD', min, max, period: 'hour' })
  const job = await cmd('vacancy', {
    title: 'Warehouse associate', officeId: denver.id, locations: [aurora.id], headcount: 2,
    manager: 'morgan@example.test', employmentType: 'part-time', workMode: 'hybrid',
    payRanges: [{ officeId: denver.id, compensation: hourly(2100, 2600) }, { officeId: aurora.id, compensation: hourly(2700, 3200) }],
    benefits: 'Health coverage & shift bonus.',
  }, manager)
  await cmd('rubric', { id: job.id, criteria: RUBRIC }, manager)
  await cmd('interview-plan', { id: job.id, plan: [{ name: 'Floor walk', stageName: 'Interview' }] }, manager)
  await approve((await cmd('request-vacancy-approval', { id: job.id, approver: 'parker@example.test' }, manager)).id)
  const published = await cmd('publish', { id: job.id }, manager)

  const feed = async board => {
    const res = await send(`/jobs/feeds/${board}.xml`)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /^application\/xml/)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.match(res.text, /^<\?xml version="1.0" encoding="UTF-8"\?>/)
    const invalid = message => assert.fail(message)
    const doc = new DOMParser({ errorHandler: { warning: invalid, error: invalid, fatalError: invalid } }).parseFromString(res.text, 'application/xml')
    const root = doc.documentElement
    assert.equal(root.tagName, 'source')
    assert.ok(value(root, 'publisher'))
    assert.equal(value(root, board === 'linkedin' ? 'publisherUrl' : 'publisherurl'), origin + '/jobs')
    const jobs = Array.from(root.getElementsByTagName('job'))
    if (board === 'linkedin') assert.equal(value(root, 'expectedJobCount'), String(jobs.length))
    return jobs
  }
  const both = () => Promise.all(boards.map(feed))
  const applyPath = (post, board) => `/jobs/${post.slug}/apply/${board}`
  const setStatus = (post, status) => cmd('post-status', { vacancy: job.id, post: post.id, status }, manager)
  const served = async () => (await state(manager)).vacancies.find(v => v.id === job.id).servedFeedPosts
  const title = 'Warehouse & inventory ]]> support'
  const postFields = {
    vacancy: job.id, title, locations: [denver.id, aurora.id], destinations: boards,
    description: 'Receive & track inventory, compare counts < 10 against the log, and help the shift lead investigate discrepancies.',
  }
  assert.equal((await send('/api/lodge/command/job-post', postFields, ivy)).status, 403)
  const post = (await cmd('job-post', postFields, manager)).posts[0]
  assert.deepEqual(await both(), [[], []], 'unselected jobs and draft posts stay out')
  await setStatus(post, 'live')
  assert.deepEqual(await served(), [post.id])
  assert.equal((await send('/jobs/' + published.slug)).status, 404)
  assert.equal((await send('/jobs/' + post.slug)).status, 404, 'board opt-in does not opt the post into the careers site')

  const [linkedin, indeed] = await both()
  assert.deepEqual([linkedin.length, indeed.length], [2, 2], 'each location has its own pay and reference')
  const references = []
  for (const [i, [city, min, max]] of [['Denver', 21, 26], ['Aurora', 27, 32]].entries()) {
    const li = linkedin[i], ind = indeed[i]
    for (const item of [li, ind]) {
      assert.equal(value(item, 'company'), 'Example & Builders')
      assert.equal(value(item, 'title'), title)
      assert.match(value(item, 'description'), /Health coverage &amp; shift bonus\./)
      assert.match(value(item, 'description'), /Receive &amp; track inventory, compare counts &lt; 10/)
      assert.ok(value(item, 'description').includes(`Pay for ${city}, CO: $${min}–$${max} an hour`))
    }
    assert.equal(value(li, 'location'), city + ', CO')
    assert.equal(value(li, 'jobtype'), 'PART_TIME')
    assert.equal(value(li, 'workplaceTypes'), 'Hybrid')
    assert.equal(value(li, 'posterEmail'), BUSINESS.accommodationContact)
    const salary = li.getElementsByTagName('salary').item(0)
    assert.deepEqual(['lowEnd', 'highEnd'].map(end => {
      const bound = salary.getElementsByTagName(end).item(0)
      return [value(bound, 'amount'), value(bound, 'currencyCode')]
    }), [[String(min), 'USD'], [String(max), 'USD']])
    assert.equal(value(salary, 'period'), 'HOURLY')
    assert.equal(value(salary, 'type'), 'BASE_SALARY')
    assert.equal(value(li, 'applyUrl'), origin + applyPath(post, 'linkedin'))
    assert.match(value(li, 'partnerJobId'), /^[a-f0-9]{40}$/)

    assert.deepEqual(['city', 'state', 'country'].map(tag => value(ind, tag)), [city, 'CO', 'US'])
    assert.equal(value(ind, 'jobtype'), 'parttime')
    assert.equal(value(ind, 'remotetype'), 'Hybrid remote')
    assert.equal(value(ind, 'salary'), `$${min}.00 - $${max}.00 per hour`)
    assert.equal(value(ind, 'email'), BUSINESS.accommodationContact)
    assert.equal(value(ind, 'sourcename'), 'Example & Builders')
    assert.equal(value(ind, 'requisitionid'), job.id)
    assert.equal(new Date(value(ind, 'date')).toISOString(), value(ind, 'date'))
    assert.equal(value(ind, 'url'), origin + applyPath(post, 'indeed') + '?source=Indeed')
    assert.match(value(ind, 'referencenumber'), /^[a-f0-9]{40}$/)
    references.push(value(ind, 'referencenumber'))
  }
  assert.equal(new Set(references).size, 2)

  const apply = async (url, name, email) => {
    const link = new URL(url)
    const page = await send(link.pathname + link.search)
    assert.equal(page.status, 200)
    const action = page.text.match(/<form method="post" enctype="multipart\/form-data" action="([^"]+)"/)[1]
    assert.equal(action, link.pathname)
    const form = new FormData()
    for (const field of ['noticeVersion', 'submissionKey']) form.set(field, page.text.match(new RegExp(`name="${field}" value="([^"]+)"`))[1])
    form.set('name', name)
    form.set('email', email)
    const invalid = await send(action, form)
    assert.equal(invalid.status, 400)
    assert.ok(invalid.text.includes(`action="${action}"`), 'validation keeps the board-specific form action')
    form.set('consent', 'yes')
    const receipt = await send(action, form)
    assert.equal(receipt.status, 200, receipt.text.slice(0, 400))
    assert.match(receipt.text, /LDG-[0-9A-F]{8}/)
  }
  await apply(value(linkedin[0], 'applyUrl'), 'Ari LinkedIn', 'ari@example.test')
  await apply(value(indeed[1], 'url'), 'Jo Indeed', 'jo@example.test')
  const { applications, sources } = await state(manager)
  const sourceNames = ['LinkedIn Limited Listing', 'Indeed (organic)']
  for (const [i, name] of ['Ari LinkedIn', 'Jo Indeed'].entries()) {
    const app = applications.find(a => a.candidateName === name)
    assert.deepEqual([app.vacancy, app.post, app.source, app.sourceEntry.type], [job.id, post.id, sourceNames[i], 'job-board'])
    assert.ok(sources.some(s => s.name === sourceNames[i] && s.type === 'job-board' && s.automatic))
  }

  const updatedTitle = 'Warehouse support'
  await cmd('job-post', { ...postFields, post: post.id, title: updatedTitle, destinations: ['indeed'], feedContact: 'boards@example.test' }, manager)
  const [optedOut, edited] = await both()
  assert.deepEqual(optedOut, [])
  assert.deepEqual(edited.map(item => value(item, 'title')), [updatedTitle, updatedTitle])
  assert.deepEqual(edited.map(item => value(item, 'referencenumber')), references)
  assert.deepEqual(edited.map(item => value(item, 'email')), ['boards@example.test', 'boards@example.test'])
  assert.equal((await send(applyPath(post, 'linkedin'))).status, 404)
  await cmd('job-post', { ...postFields, post: post.id }, manager)

  const absent = async () => {
    assert.deepEqual(await both(), [[], []])
    assert.deepEqual(await served(), [])
    for (const board of boards) assert.equal((await send(applyPath(post, board))).status, 404)
  }
  await setStatus(post, 'paused')
  await absent()
  await setStatus(post, 'live')
  await cmd('vacancy-privacy', { id: job.id, confidential: true, publicTitle: 'Neutral opening' })
  assert.match((await send('/jobs')).text, /Neutral opening/)
  await absent()
  await cmd('vacancy-privacy', { id: job.id, confidential: false })
  await cmd('vacancy-internal', { id: job.id, internalOnly: true }, manager)
  await absent()
  await cmd('vacancy-internal', { id: job.id, internalOnly: false }, manager)
  assert.deepEqual((await both()).map(jobs => jobs.length), [2, 2])
  await cmd('unpublish', { id: job.id, reason: 'Review the terms again' }, manager)
  await absent()
  await cmd('publish', { id: job.id }, manager)
  await setStatus(post, 'closed')
  await absent()

  const next = (await cmd('job-post', { ...postFields, title: 'Warehouse lead', locations: [denver.id] }, manager)).posts.at(-1)
  await setStatus(next, 'live')
  assert.deepEqual((await both()).map(jobs => jobs.map(item => value(item, 'title'))), [['Warehouse lead'], ['Warehouse lead']])
  await cmd('close-vacancy', { id: job.id, reason: 'Hiring complete' }, manager)
  assert.deepEqual(await both(), [[], []])
  for (const board of boards) assert.equal((await send(applyPath(next, board))).status, 404)
}
