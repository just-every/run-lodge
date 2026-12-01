import type { State } from '../core/state'
import { EMPLOYMENT_TYPES } from '../core/labels'
import { taggedJobPath, type FreeBoard } from '../careers/free-feeds'
import { freeFeedListings, indeedLocation, type Listing } from '../records/posts'
import { publicPay } from '../records/pay-transparency'

const xml = (tag: string, value: string | number) => {
  const safe = String(value).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replaceAll(']]>', ']]]]><![CDATA[>')
  return `<${tag}><![CDATA[${safe}]]></${tag}>`
}

function descriptionHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .split(/\n{2,}/).map(p => `<p>${p.replaceAll('\n', '<br>')}</p>`).join('')
}

type Range = ReturnType<typeof publicPay>['ranges'][number]
const LINKEDIN_PERIOD: Record<string, string> = { year: 'YEARLY', month: 'MONTHLY', hour: 'HOURLY' }
const LINKEDIN_TYPE: Record<string, string> = { 'full-time': 'FULL_TIME', 'part-time': 'PART_TIME', contract: 'CONTRACT' }
const INDEED_TYPE: Record<string, string> = { 'full-time': 'fulltime', 'part-time': 'parttime' }
const LINKEDIN_MODE: Record<string, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' }
const INDEED_MODE: Record<string, string> = { onsite: '', hybrid: 'Hybrid remote', remote: 'Fully remote' }

function linkedInSalary(ranges: Range[]) {
  const [range] = ranges
  // The board's structured base salary is one range in whole dollars. Keep
  // exact values for every approved location in the description in all cases.
  if (!range || range.min % 100 || range.max % 100 || ranges.some(r => r.min !== range.min || r.max !== range.max || r.period !== range.period)) return ''
  return '<salaries><salary>' +
    '<highEnd>' + xml('amount', range.max / 100) + xml('currencyCode', range.currency) + '</highEnd>' +
    '<lowEnd>' + xml('amount', range.min / 100) + xml('currencyCode', range.currency) + '</lowEnd>' +
    xml('period', LINKEDIN_PERIOD[range.period]) + xml('type', 'BASE_SALARY') +
    '</salary></salaries>'
}

function linkedInJob(l: Listing, company: string, url: string, pay: ReturnType<typeof publicPay>) {
  const employment = LINKEDIN_TYPE[l.v.employmentType]
  const type = employment ? xml('jobtype', employment) : ''
  const description = descriptionHtml([!employment && 'Employment type: Temporary', pay.text, l.description].filter(Boolean).join('\n\n'))
  const locations = pay.ranges.map(r => /^remote \(us\)$/i.test(r.location) ? 'United States' : r.location)
  const alternates = locations.length > 1 ? '<alternateLocations>' + locations.map(location => xml('alternateLocation', location)).join('') + '</alternateLocations>' : ''
  return '<job>' + xml('partnerJobId', l.v.id.replaceAll('-', '') + l.id) + xml('company', company) +
    xml('title', l.title) + xml('description', description) + xml('applyUrl', url) +
    xml('companyId', l.post!.feeds.linkedin.companyId) + xml('location', locations[0]) + alternates +
    xml('workplaceTypes', LINKEDIN_MODE[l.v.workMode]) + type + linkedInSalary(pay.ranges) +
    xml('posterEmail', l.post!.feeds.linkedin.email) + '</job>'
}

function indeedJobs(l: Listing, company: string, url: string, pay: ReturnType<typeof publicPay>) {
  const date = l.post!.history.find((event: { status: string }) => event.status === 'live').at
  const employment = INDEED_TYPE[l.v.employmentType]
  const description = descriptionHtml([!employment && `Employment type: ${EMPLOYMENT_TYPES[l.v.employmentType]}`, pay.text, l.description].filter(Boolean).join('\n\n'))
  return pay.ranges.map((r, i) => {
    const { city, state } = indeedLocation(r.location, l.v.workMode)!
    const salary = `$${(r.min / 100).toFixed(2)} - $${(r.max / 100).toFixed(2)} per ${r.period}`
    return '<job>' + xml('title', l.title) + xml('date', date) +
      xml('referencenumber', [l.v.id, l.id, l.offices[i]].join('-')) + xml('requisitionid', l.v.id) + xml('url', url) +
      xml('company', company) + xml('sourcename', company) + xml('city', city) + xml('state', state) + xml('country', 'US') +
      xml('email', l.post!.feeds.indeed.email) + xml('description', description) + xml('salary', salary) +
      xml('jobtype', employment ?? '') + xml('remotetype', INDEED_MODE[l.v.workMode]) + '</job>'
  }).join('')
}

/** Format guides: learn.microsoft.com/linkedin/talent/job-postings/xml-feeds-development-guide
 *  and docs.indeed.com/job-sync-xml/xml-feed. Both URLs serve the current full snapshot of opted-in posts. */
export async function freeFeed(s: State, board: FreeBoard, origin: string) {
  const company = s.find('business', 'main')?.name ?? ''
  const listings = await freeFeedListings(s, board)
  const publisher = xml('publisher', 'Lodge') + xml(board === 'linkedin' ? 'publisherUrl' : 'publisherurl', new URL('/jobs', origin).href)
  const count = board === 'linkedin' ? xml('expectedJobCount', listings.length) : ''
  const jobs = listings.map(l => {
    const url = new URL(taggedJobPath(l.slug, board), origin).href
    const pay = publicPay(s, l.v, l.post)
    return board === 'linkedin' ? linkedInJob(l, company, url, pay) : indeedJobs(l, company, url, pay)
  })
  return '<?xml version="1.0" encoding="UTF-8"?><source>' + publisher + count + jobs.join('') + '</source>'
}

export function feedResponse(body: string) {
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}
