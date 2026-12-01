import branding from '../../branding.json'
import { feedApplyPath, type FreeBoard } from '../careers/free-boards'
import type { State } from '../core/state'
import { publicPay } from '../records/pay-transparency'
import { feedContact, type FeedListing } from '../records/posts'
import { EMPLOYMENT_TYPES } from '../core/labels'

const LINKEDIN_TYPES: Record<string, string> = { 'full-time': 'FULL_TIME', 'part-time': 'PART_TIME', contract: 'CONTRACT' }
const LINKEDIN_PERIODS: Record<string, string> = { year: 'YEARLY', month: 'MONTHLY', hour: 'HOURLY' }
const LINKEDIN_MODES: Record<string, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' }
const INDEED_TYPES: Record<string, string> = { 'full-time': 'fulltime', 'part-time': 'parttime', contract: 'contract', temporary: 'temporary' }
const INDEED_MODES: Record<string, string> = { hybrid: 'Hybrid remote', remote: 'Fully remote' }

function node(name: string, value: unknown) {
  // Retain all XML 1.0 characters and prevent user text from ending a CDATA section.
  const clean = String(value ?? '').replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/\]\]>/g, ']]]]><![CDATA[>')
  return `<${name}><![CDATA[${clean}]]></${name}>`
}

/** Render the documented LinkedIn and Indeed XML elements for one employer. */
export function jobFeed(s: State, board: FreeBoard, listings: FeedListing[], origin: string, paragraphs: (text: string) => string) {
  const company = s.find('business', 'main')?.name ?? ''
  const jobs = listings.flatMap(({ v, post, title, description, offices, slug }) => {
    const pay = publicPay(s, v, post)
    const details = paragraphs(pay.text) + paragraphs(description)
    const url = new URL(feedApplyPath(board, slug), origin)
    if (board === 'indeed') url.searchParams.set('source', 'Indeed')
    const contact = feedContact(s, post)
    const date = post.history.find((entry: { status: string }) => entry.status === 'live')?.at ?? v.publishedAt
    // The seed's offices are US locations. Each location gets its own stable ID and pay.
    return offices.map((office, i) => {
      const range = pay.ranges[i]
      const id = post.id + office.replaceAll('-', '')
      const location = range.location ?? ''
      const [city, state = ''] = location.split(/,\s*(?=[A-Z]{2}$)/)
      const min = range.min / 100, max = range.max / 100
      const shared = node('title', title) + node('company', company)
      if (board === 'linkedin') {
        const type = LINKEDIN_TYPES[v.employmentType]
        const body = type ? details : paragraphs(EMPLOYMENT_TYPES[v.employmentType] ?? '') + details
        const bound = (end: string, amount: number) => `<${end}>${node('amount', amount)}${node('currencyCode', range.currency)}</${end}>`
        // LinkedIn's amount fields accept integers. Exact fractional rates remain in the description.
        const salary = Number.isInteger(min) && Number.isInteger(max)
          ? `<salaries><salary>${bound('highEnd', max)}${bound('lowEnd', min)}${node('period', LINKEDIN_PERIODS[range.period])}${node('type', 'BASE_SALARY')}</salary></salaries>`
          : ''
        return '<job>' + shared + node('description', body) + node('partnerJobId', id) + node('applyUrl', url.href) +
          node('location', location) + (type ? node('jobtype', type) : '') +
          node('workplaceTypes', LINKEDIN_MODES[v.workMode]) + node('posterEmail', contact) + salary + '</job>'
      }
      const salary = `$${min.toFixed(2)} - $${max.toFixed(2)} per ${range.period}`
      return '<job>' + shared + node('date', date) + node('referencenumber', id) + node('requisitionid', v.id) +
        node('url', url.href) + node('sourcename', company) + node('email', contact) + node('jobtype', INDEED_TYPES[v.employmentType]) +
        node('description', details) + node('city', city) + node('state', state) + node('country', 'US') +
        node('remotetype', INDEED_MODES[v.workMode]) + node('salary', salary) + '</job>'
    })
  })
  const publisher = node('publisher', branding.name) + node(board === 'linkedin' ? 'publisherUrl' : 'publisherurl', new URL('/jobs', origin).href)
  const count = board === 'linkedin' ? node('expectedJobCount', jobs.length) : ''
  return `<?xml version="1.0" encoding="UTF-8"?>\n<source>${publisher}${count}${jobs.join('\n')}</source>`
}
