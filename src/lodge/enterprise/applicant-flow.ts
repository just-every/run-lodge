import { Hono } from 'hono'
import type { Bindings } from '../../auth.server'
import { actorFor, load, save, signedIn } from '../core/store'
import { requireThat, type Data } from '../core/types'
import { esc, formBody, page } from '../http/public'
import { languageTag } from '../languages/posts'
import { canPublishQuestionnaire, publishQuestionnaire, QUESTION_GROUPS, questionnaireSettings } from '../records/self-identification'
import { applicantFlow } from '../views/applicant-flow'

export const applicantFlowPages = new Hono<{ Bindings: Bindings }>()
const path = '/enterprise/applicant-flow'
const exportPath = '/api/lodge/download/applicant-flow'

function editor(vacancy: Data, language: string, settings: ReturnType<typeof questionnaireSettings>) {
  const q = settings.questionnaire
  const target = path + '?' + new URLSearchParams({ job: vacancy.id, language })
  const hidden = `<input type="hidden" name="vacancy" value="${esc(vacancy.id)}"><input type="hidden" name="language" value="${esc(language)}"><input type="hidden" name="version" value="${settings.version}">`
  const field = (label: string, name: string, value: string | undefined, length: number) =>
    `<label>${label}<input name="${name}" value="${esc(value)}" maxlength="${length}" required></label>`
  return `<details${!q ? ' open' : ''}><summary>Edit voluntary questionnaire for ${esc(vacancy.title)} (${esc(language)})</summary>
<p>${q ? `Version ${q.version} is published.` : 'No reviewed questionnaire is published in this language.'} Add the exact questions, choices and notice your employer reviewed. Fill the OFCCP sections that apply to this job. Applicants can skip any question.</p>
<form method="post" action="${esc(target)}">
${hidden}
${field('Questionnaire title', 'title', q?.title, 160)}
<label>Voluntary self-identification notice<textarea name="notice" rows="5" maxlength="8000" required>${esc(q?.notice)}</textarea></label>
${field('Consent checkbox text', 'consentLabel', q?.consentLabel, 500)}
${field('Label for explicitly declining', 'declineLabel', q?.declineLabel, 240)}
${Object.entries(QUESTION_GROUPS).map(([group, { label, slots }]) => {
    const questions = q?.questions.filter(question => question.group === group) ?? []
    return `<fieldset><legend>${label}</legend>${Array.from({ length: slots }, (_, i) => {
      const question = questions[i], name = `${group}-${i}`
      return `<details${question || (group === 'eeo' && i === 0) ? ' open' : ''}><summary>${label} question ${i + 1}</summary>
<label>Question text<textarea name="${name}-text" rows="3" maxlength="4000">${esc(question?.text)}</textarea></label>
<label>Answer choices, one per line<textarea name="${name}-choices" rows="4">${esc(question?.options.join('\n'))}</textarea></label></details>`
    }).join('')}</fieldset>`
  }).join('')}
<label><input type="checkbox" name="reviewed" value="yes" required> The employer reviewed these questions, their applicability and the privacy notices for this job and language.</label>
<button name="intent" value="publish">Publish questionnaire</button></form>
${q ? `<form method="post" action="${esc(target)}">${hidden}<button name="intent" value="unpublish">Unpublish questionnaire</button></form>` : ''}
</details>`
}

applicantFlowPages.get(path, async c => {
  const s = await load(c.env.DB), a = actorFor(await signedIn(c.req.raw, c.env), s)
  const job = c.req.query('job'), intake = c.req.query('path')
  const report = applicantFlow(s, a, { job, path: intake })
  const language = languageTag(c.req.query('language') || 'en')
  const chosen = job ? s.get('vacancy', job) : null
  const edit = chosen && canPublishQuestionnaire(a, chosen) ? editor(chosen, language, questionnaireSettings(s, chosen.id, language)) : ''
  const filters = new URLSearchParams()
  if (job) filters.set('job', job)
  if (intake) filters.set('path', intake)
  const download = exportPath + '?' + filters
  filters.set('detail', '1')
  const counts = (x: typeof report.totals) =>
    `<p>${x.applicants} applicants · ${x.answered} answered · ${x.declined} declined · ${x.noResponse} no response · ${x.notOffered} not offered</p>`
  const options = (values: { id: string; title: string }[], selected?: string) =>
    `<option value="">All</option>${values.map(v => `<option value="${esc(v.id)}"${v.id === selected ? ' selected' : ''}>${esc(v.title)}</option>`).join('')}`
  return page('Applicant flow', `<h1>Applicant flow</h1><p><a href="/app">Back to Lodge</a> · <a href="/enterprise/compliance">Compliance records</a></p>
<form method="get" action="${path}" class="filters">
<label>Job<select name="job">${options(report.jobs, job)}</select></label>
<label>Intake path<select name="path">${options(report.paths.map(p => ({ id: p, title: p })), intake)}</select></label>
${report.jobs.some(j => canPublishQuestionnaire(a, s.get('vacancy', j.id))) ? `<label>Questionnaire language<input name="language" value="${esc(language)}" maxlength="35"></label>` : ''}
<button type="submit">Apply filters</button></form>
${edit}
<section><h2>Report totals</h2>${counts(report.totals)}
<p><a href="${esc(download)}">Download aggregate report (JSON)</a></p>
<p><a href="${esc(exportPath + '?' + filters)}">Download restricted applicant records (JSON)</a></p>
<details><summary>Report definitions</summary>${Object.values(report.definitions).map(d => `<p>${esc(d)}</p>`).join('')}</details></section>
${report.groups.map(g => `<section><h2>${esc(report.jobs.find(j => j.id === g.job)?.title)} · ${esc(g.path)}</h2>${counts(g.counts)}
<h3>Dispositions</h3><ul>${g.dispositions.map(d => `<li>${esc(d.status)}${d.label ? ' · ' + esc(d.label) : ''} (${d.count})</li>`).join('')}</ul>
${g.questions.length ? `<details><summary>Question counts</summary><ul>${g.questions.map(q => `<li>${esc(QUESTION_GROUPS[q.group as keyof typeof QUESTION_GROUPS].label)} · ${esc(q.text)} (${esc(q.language)}, version ${q.version}): ${q.answered} answered, ${q.declined} declined, ${q.noResponse} no response</li>`).join('')}</ul></details>` : ''}
</section>`).join('')}`)
})

applicantFlowPages.post(path, async c => {
  const s = await load(c.env.DB), a = actorFor(await signedIn(c.req.raw, c.env), s)
  requireThat(Number(c.req.header('content-length') ?? 0) <= 512_000, 'Questionnaire is too large', 413)
  const form = await formBody(c)
  const questions = Object.entries(QUESTION_GROUPS).flatMap(([group, { slots }]) => Array.from({ length: slots }, (_, i) => {
    const text = String(form.get(`${group}-${i}-text`) ?? '').trim()
    const choices = String(form.get(`${group}-${i}-choices`) ?? '')
    const options = choices.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    return { group, text, options }
  }).filter(q => q.text || q.options.length))
  publishQuestionnaire(s, a, { ...Object.fromEntries(form), reviewed: form.get('reviewed') === 'yes', questions })
  await save(c.env.DB, s, a)
  return c.redirect(path + '?' + new URLSearchParams({ job: String(form.get('vacancy')), language: languageTag(form.get('language')) }), 303)
})
