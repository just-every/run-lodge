import { Hono } from 'hono'
import type { Bindings } from '../../auth.server'
import { actorFor, load, save, signedIn } from '../core/store'
import { Fault, requireThat, type Data } from '../core/types'
import { esc, formBody, page, sameOrigin } from '../http/public'
import { analysisScope } from '../analysis/scope'
import { CADENCE, MONTHLY_CADENCE, type Frequency } from './calendar'
import type { calculate } from './calculate'
import { cancelReport, enableReport, openReport, ownedReports, reportAdmin, reportAttempts, reportInbox, reportPreview } from './schedules'

export const reportPages = new Hono<{ Bindings: Bindings }>()
export const isReportPage = (path: string) => /^\/(?:api\/lodge\/)?reports\/(?:weekly|monthly|inbox)(?:\/|$)/.test(path)
const json = (path: string) => path.startsWith('/api/')
reportPages.use('*', async (c, next) => { await next(); c.header('cache-control', 'no-store'); c.header('referrer-policy', 'same-origin') })
reportPages.onError((error, c) => {
  const fault = error instanceof Fault ? error : new Fault(503, 'Recruiting reports are unavailable')
  return json(c.req.path) ? Response.json({ error: fault.message }, { status: fault.status }) : page('Recruiting reports', `<h1>Recruiting reports</h1><p role="alert">${esc(fault.message)}</p><a href="/app">Back to workspace</a>`, fault.status)
})
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${esc(value)}">`
type Job = { id: string; title: string }

function reportContents(report: ReturnType<typeof calculate>, jobs: Job[]) {
  const counts = (label: string, numerator: number, denominator: number) =>
    `<li>${esc(label)} · ${numerator} of ${denominator}</li>`
  return `<p>${esc(report.period.from)} through ${esc(report.period.to)} · ${esc(report.zone)}</p>
<h2>Source conversion</h2><p>${esc(report.source.definition)}</p><ul>
${[report.source.total, ...report.source.groups].map(group => counts(group.label, group.numerator, group.denominator)).join('')}</ul>
<h2>Recruiting funnel</h2><p>${esc(report.funnel.definition)}</p>${report.funnel.jobs.map(job =>
    `<h3>${esc(jobs.find(j => j.id === job.job)?.title ?? job.job)}</h3><ul>${job.stages.map(stage => counts(stage.stage, stage.numerator, stage.denominator)).join('')}</ul>`).join('')}
<p>${esc(report.limitations.join(' '))}</p>`
}

function document(frequency: Frequency, jobs: Job[], rows: Data[], draft?: Awaited<ReturnType<typeof reportPreview>>) {
  const monthly = frequency === 'monthly', label = monthly ? 'Monthly' : 'Weekly', path = '/reports/' + frequency
  const title = label + ' source and funnel reports', preview = draft?.preview
  const review = draft && preview ? `<section aria-label="Review ${frequency} report"><h2>Review ${frequency} report</h2>
<dl class="application-email-facts"><dt>Jobs</dt><dd>${esc(jobs.filter(job => preview.jobs.includes(job.id)).map(job => job.title).join(', '))}</dd>
<dt>Recipients</dt><dd>${esc(preview.recipients.join(', '))}</dd><dt>Business time zone</dt><dd>${esc(preview.zone)}</dd>
<dt>First due instant</dt><dd>${esc(preview.dueAt)}</dd>${monthly ? '<dt>Destination</dt><dd>Each recipient’s private Lodge inbox</dd>' : `<dt>Sender</dt><dd>${esc(preview.from)}</dd><dt>Monitored reply address</dt><dd>${esc(preview.replyTo)}</dd>`}</dl>
<p>These samples use the records available today. Lodge recomputes each report with current access when it is opened.</p>
${draft.samples.map(sample => `<h3>${esc(sample.recipient)}</h3>${monthly ? reportContents(sample.report, jobs) : `<pre class="sign-doc">${esc(JSON.stringify(sample.report, null, 2))}</pre>`}`).join('')}
<form method="post" action="${path}">${preview.jobs.map((id: string) => hidden('jobs', id)).join('')}${preview.recipients.map((email: string) => hidden('recipients', email)).join('')}
${hidden('firstDate', preview.firstDate)}${hidden('clock', preview.clock)}${hidden('reviewKey', draft.reviewKey)}
<label><input type="checkbox" name="reviewed" value="yes" required> I reviewed the recipients, exact cadence, metrics and ${monthly ? 'inbox destination' : 'sender'}</label>
<label><input type="checkbox" name="enabled" value="yes" required> Enable ${frequency} ${monthly ? 'inbox' : 'email'} reports</label>
<button type="submit">Enable reviewed ${frequency} report</button></form></section>` : ''
  return page(title, `<h1>${title}</h1><p><a href="/analysis">Recruiting analysis</a> · ${monthly ? '<a href="/reports/inbox">My report inbox</a>' : '<a href="/application-emails/settings">Installation sender settings</a>'}</p>
<p>${esc(monthly ? MONTHLY_CADENCE : CADENCE)}</p>
<p>${monthly ? 'Choose the jobs and recruiting team members to include. Each recipient can open their report while they have access to every selected job.' : 'Sending starts off. A current human admin reviews exact native recipients and the authenticated installation sender. Each recipient gets a separately scoped aggregate. Private candidate evidence stays behind sign-in. Slack remains unavailable until its installation and destination are authorized.'}</p>
${review}
<h2>Prepare a ${frequency} report</h2><form method="post" action="${path}/preview"><fieldset><legend>Jobs</legend>${jobs.map(job => `<label><input type="checkbox" name="jobs" value="${esc(job.id)}"${preview?.jobs.includes(job.id) ? ' checked' : ''}> ${esc(job.title)}</label>`).join('')}</fieldset>
<label>Native recipient email addresses, separated by commas<input name="recipientText" required maxlength="4096" value="${esc(preview?.recipients.join(', ') ?? '')}"></label>
${monthly ? `<label>First delivery month<input type="month" name="firstMonth" required value="${esc(preview?.firstDate.slice(0, 7) ?? '')}"></label>` : `<label>First delivery date<input type="date" name="firstDate" required value="${esc(preview?.firstDate ?? '')}"></label>`}
<label>Local delivery time<input type="time" name="clock" required value="${esc(preview?.clock ?? '09:00')}"></label><button type="submit">Preview ${frequency} report</button></form>
<h2>Reviewed schedules and outcomes</h2><p>${monthly ? 'Withheld recipients need a new review before future reports can reach their inbox.' : 'Provider acceptance does not prove delivery. Failed, withheld and uncertain recipients are suspended, including later periods, until a new schedule is reviewed. An uncertain occurrence is never automatically retried. Cancellation stops future requests but cannot recall a request already made.'}</p>
${rows.map(row => `<section><h3>${label} at ${esc(row.clock)} in ${esc(row.zone)}</h3><p>${esc(row.status)} · Next date: ${esc(row.nextDate)}</p><p>Recipients: ${esc(row.recipients.join(', '))}</p>
${row.enabled ? `<form method="post" action="${path}/${esc(row.id)}/cancel"><button type="submit">Cancel ${frequency} report</button></form>` : ''}
<ul>${row.attempts.map((attempt: Data) => `<li>${esc(attempt.date)} · ${esc(attempt.recipient)} · ${esc(attempt.status === 'handed' ? 'Accepted by the provider; delivery unconfirmed' : attempt.status)}${attempt.reason ? `<p>${esc(attempt.reason)}</p>` : ''}</li>`).join('')}</ul></section>`).join('') || `<p>No ${frequency} report is enabled.</p>`}`)
}

for (const base of ['', '/api/lodge']) {
  reportPages.get(base + '/reports/inbox', async c => {
    const session = await signedIn(c.req.raw, c.env), s = await load(c.env.DB), a = actorFor(session, s)
    const reports = await reportInbox(c.env, s, a)
    return json(c.req.path) ? Response.json({ reports }) : page('My report inbox', `<h1>My report inbox</h1><p><a href="/app">Back to workspace</a></p>
${reports.length ? `<ul>${reports.map(r => `<li><a href="/reports/inbox/${esc(r.id)}">${esc(r.period.from)} through ${esc(r.period.to)} · ${esc(r.jobs.join(', '))}</a></li>`).join('')}</ul>` : '<p>No monthly reports are available to you yet.</p>'}`)
  })
  for (const frequency of ['weekly', 'monthly'] as const) {
    const path = '/reports/' + frequency, prefix = base + path
    reportPages.get(prefix, async c => {
      const session = await signedIn(c.req.raw, c.env), s = await load(c.env.DB), a = actorFor(session, s)
      const rows = ownedReports(s, a, frequency).map(row => ({ ...row, attempts: reportAttempts(s, row) }))
      return json(c.req.path) ? Response.json({ schedules: rows }) : document(frequency, (await analysisScope(s, a, c.env)).jobs, rows)
    })
    for (const previewing of [true, false]) reportPages.post(prefix + (previewing ? '/preview' : ''), async c => {
      await sameOrigin(c)
      const session = await signedIn(c.req.raw, c.env), s = await load(c.env.DB), a = actorFor(session, s)
      reportAdmin(a)
      requireThat(Number(c.req.header('content-length') ?? 0) <= 16384, 'Report request is too large', 413)
      let body: Data
      if (json(c.req.path)) {
        try { body = await c.req.json() } catch { throw new Fault(400, 'Send a report object') }
      } else {
        const form = await formBody(c)
        if (frequency === 'monthly' && form.has('firstMonth')) {
          form.set('firstDate', form.get('firstMonth') + '-01')
          form.delete('firstMonth')
        }
        body = { ...Object.fromEntries(form.entries()), jobs: form.getAll('jobs'), recipients: form.has('recipientText') ? String(form.get('recipientText')).split(',').map(x => x.trim().toLowerCase()).filter(Boolean) : form.getAll('recipients'), reviewed: form.get('reviewed') === 'yes', enabled: form.get('enabled') === 'yes' }
      }
      requireThat(body && typeof body === 'object' && !Array.isArray(body) && JSON.stringify(body).length <= 16384, 'Send a bounded report object')
      requireThat(Object.keys(body).every(key => ['jobs', 'recipients', 'firstDate', 'clock', 'channel', 'reviewKey', 'reviewed', 'enabled', 'recipientText'].includes(key)), 'Unknown report fields are refused')
      if (previewing) {
        const draft = await reportPreview(c.env, s, a, body, frequency)
        if (json(c.req.path)) return Response.json(draft)
        const rows = ownedReports(s, a, frequency).map(row => ({ ...row, attempts: reportAttempts(s, row) }))
        return document(frequency, (await analysisScope(s, a, c.env)).jobs, rows, draft)
      }
      const schedule = await enableReport(c.env, s, a, body, frequency)
      await save(c.env.DB, s, a)
      return json(c.req.path) ? Response.json({ schedule }, { status: 201 }) : c.redirect(path, 303)
    })
    reportPages.post(prefix + '/:id/cancel', async c => {
      await sameOrigin(c)
      const session = await signedIn(c.req.raw, c.env), s = await load(c.env.DB), a = actorFor(session, s)
      cancelReport(s, a, c.req.param('id')!, frequency)
      await save(c.env.DB, s, a)
      return json(c.req.path) ? Response.json({ canceled: true }) : c.redirect(path, 303)
    })
    const openPath = frequency === 'monthly' ? base + '/reports/inbox/:id' : prefix + '/open/:id'
    reportPages.get(openPath, async c => {
      const session = await signedIn(c.req.raw, c.env), s = await load(c.env.DB), a = actorFor(session, s)
      const report = await openReport(c.env, s, a, c.req.param('id')!, frequency)
      const download = c.req.query('download') === '1'
      if (json(c.req.path) || download) return Response.json(report, { headers: { 'cache-control': 'no-store', ...(download ? { 'content-disposition': `attachment; filename="${frequency}-report.json"` } : {}) } })
      const title = `Private ${frequency} report`
      const jobs = report.funnel.jobs.map(job => ({ id: job.job, title: s.get('vacancy', job.job).title }))
      return page(title, `<h1>${title}</h1>${frequency === 'monthly' ? `<p><a href="/reports/inbox">My report inbox</a></p>${reportContents(report, jobs)}` : `<p>Recomputed with current author and recipient access. Candidate evidence is excluded.</p><pre class="sign-doc">${esc(JSON.stringify(report, null, 2))}</pre>`}<a href="?download=1">Download current report</a>`)
    })
  }
}
