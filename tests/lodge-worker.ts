import { agentResponse } from '../src/lodge/agent-door/index.ts'
import { weeklyPages } from '../src/lodge/reports/pages'
import { bulkInvitationPages } from '../src/lodge/operations/bulk-invitations-page'
import { enterprisePages } from '../src/lodge/enterprise/http'
import { schedulePages } from '../src/lodge/analysis/schedule-pages'
import analysisCss from '../public/lodge-analysis.css'
import { analysisPages } from '../src/lodge/analysis/pages'
import { crmReplyPages } from '../src/lodge/crm/reply-pages'
import { crmPages } from '../src/lodge/crm/pages'
import { lodgeEmail } from '../src/lodge/crm/email'
import { reminderPages } from '../src/lodge/reminders/pages'
import { applicationEmailPages } from '../src/lodge/http/application-email-pages'
import { capturePages } from '../src/lodge/http/capture-pages'
import { surveyPages } from '../src/lodge/surveys/http'
import { candidatePages } from '../src/lodge/http/candidate-pages'
import { staticAssetResponse } from '../src/base/static-assets'
import { careersHostResponse } from '../src/lodge/careers/host'
import { afterWrite, scheduledRun } from '../src/lodge/notify/run'
// The Worker under test: Lodge's real auth, applicant pages and API routes,
// without the TanStack document renderer (the browser journeys cover that).
import { authResponse, type Bindings } from '../src/auth.server'
import { api } from '../src/lodge/http/api'
import { publicPages } from '../src/lodge/http/public'
import { embedPages, isEmbedPage } from '../src/lodge/http/embed'
import { eventPages } from '../src/lodge/http/event-pages'
import { privacyPages } from '../src/lodge/http/privacy-pages'
import { isSignPage, signPages } from '../src/lodge/http/sign-pages'
import publicCss from '../public/lodge-public.css'
import candidateCss from '../public/lodge-candidate.css'
import themeCss from '../public/rer-theme.css'
import fontsCss from '../public/fonts/fonts.css'
import { createPortability, PortabilityError } from '@runeditrun/rer/modules/portability'
import portabilityPolicy from '../scripts/installer/portability-policy.mjs'

// Fixture clock exists only in this test Worker, never in the shipped server.
const RealDate = Date
let testNow: number | undefined
function setClock(at: string) {
  testNow = RealDate.parse(at)
  globalThis.Date = class extends RealDate {
    constructor(value?: any) { super(value === undefined ? testNow! : value) }
    static now() { return testNow! }
  } as DateConstructor
}
// D1's transaction guards must observe the same fixture clock as native auth.
// Keep the real statements and batches; substitute only SQLite's wall clock.
function clockBindings(env: Bindings): Bindings {
  const fixture = (env as any).TEST_CLOCK
  if (!fixture) return env
  if (testNow === undefined) setClock(fixture)
  const DB = new Proxy(env.DB, { get(target, key) {
    if (key === 'prepare') return (sql: string) => target.prepare(sql.replace(/\bunixepoch\(\s*\)/gi, '(' + Math.floor(testNow! / 1000) + ')'))
    const value = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  return { ...env, DB }
}
export default {
  email: (message: ForwardableEmailMessage, env: Bindings) => lodgeEmail(message, clockBindings(env)),
  scheduled: (controller: ScheduledController, env: Bindings) => scheduledRun(controller, clockBindings(env)),
  async fetch(request: Request, env: Bindings, execution: ExecutionContext) {
    env = clockBindings(env)
    const fixture = (env as any).TEST_CLOCK
    if (fixture && new URL(request.url).pathname === '/__test/clock') { setClock((await request.json() as any).at); return Response.json({ ok: true }) }
    if ((env as Bindings & { TEST_PORTABILITY?: string }).TEST_PORTABILITY === '1' &&
        request.method === 'POST' && new URL(request.url).pathname === '/__test/reject-archive') {
      return rejectArchive(request, env.DB)
    }
    return afterWrite(request, await route(request, env, execution), env) },
}

// Run each full staged import beside D1 to avoid a host RPC for every statement.
async function rejectArchive(request: Request, db: D1Database) {
  const { manifest, part, hashes } = await request.json() as Record<string, unknown>
  const { imports } = await createPortability({ db, policy: portabilityPolicy })
  const id = await imports.create(manifest)
  try {
    await imports.uploadPart(id, 0, part)
    let refusal = null
    try { await imports.finalize(id, hashes) }
    catch (error) {
      if (!(error instanceof PortabilityError)) throw error
      refusal = error.code
    }
    const { phase } = await imports.status(id)
    const records = await db.prepare('SELECT COUNT(*) AS n FROM l_records').first('n')
    const importJobs = await db.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first('n')
    return Response.json({ refusal, phase, records, importJobs })
  } finally { await imports.abort(id) }
}

async function route(request: Request, env: Bindings, execution: ExecutionContext) {
  const careers = await careersHostResponse(request, env, async req => await staticAssetResponse(req, env) ?? (/^\/privacy-requests(\/|$)/.test(new URL(req.url).pathname) ? privacyPages.fetch(req, env, execution) : publicPages.fetch(req, env, execution)))
  if (careers) return careers
  const asset = await staticAssetResponse(request, env)
  if (asset) return asset
  // The stylesheets a hosted Worker serves from its assets, so pages in a browser look as shipped.
  const sheet = ({ '/lodge-analysis.css': analysisCss, '/lodge-candidate.css': candidateCss, '/lodge-public.css': publicCss, '/rer-theme.css': themeCss, '/fonts/fonts.css': fontsCss } as Record<string, string>)[new URL(request.url).pathname]
  if (sheet) return new Response(sheet, { headers: { 'content-type': 'text/css' } })
  if (/^\/enterprise\/invitations(?:\/|$)/.test(new URL(request.url).pathname)) return bulkInvitationPages.fetch(request, env, execution)
  if (/^\/(?:enterprise|scim)(?:\/|$)/.test(new URL(request.url).pathname) || new URL(request.url).pathname.startsWith('/auth/oidc/lodge-okta/')) return enterprisePages.fetch(request, env, execution)
  const door = await agentResponse(request, env)
  if (door) return door
  const auth = await authResponse(request, env)
  if (auth) return auth
  const path = new URL(request.url).pathname
  if (/^\/candidate(\/|$)/.test(path)) return candidatePages.fetch(request, env, execution)
  if (path.startsWith('/careers/') || path === '/jobs' || path.startsWith('/jobs/') || path.startsWith('/availability/')) return publicPages.fetch(request, env, execution)
    if (new URL(request.url).pathname.startsWith('/reports/weekly') || new URL(request.url).pathname.startsWith('/api/lodge/reports/weekly')) return weeklyPages.fetch(request, env, execution)
  if (new URL(request.url).pathname.startsWith('/analysis/schedules') || new URL(request.url).pathname.startsWith('/api/lodge/analysis/schedules')) return schedulePages.fetch(request, env, execution)
    if (new URL(request.url).pathname === '/analysis' || new URL(request.url).pathname.startsWith('/analysis/') || new URL(request.url).pathname.startsWith('/api/lodge/analysis')) return analysisPages.fetch(request, env, execution)
  if (new URL(request.url).pathname.startsWith('/crm/reply/')) return crmReplyPages.fetch(request, env, execution)
    if (/^\/crm(\/|$)/.test(new URL(request.url).pathname)) return crmPages.fetch(request, env, execution)
  if (new URL(request.url).pathname.startsWith('/reminders/')) return reminderPages.fetch(request, env, execution)
  if (new URL(request.url).pathname.startsWith('/application-emails/')) return applicationEmailPages.fetch(request, env, execution)
  if (/^\/capture(\/|$)/.test(new URL(request.url).pathname)) return capturePages.fetch(request, env, execution)
  if (new URL(request.url).pathname.startsWith('/surveys/')) return surveyPages.fetch(request, env, execution)
  if (isSignPage(path)) return signPages.fetch(request, env, execution)
  if (isEmbedPage(path)) return embedPages.fetch(request, env, execution)
  if (path.startsWith('/events/')) return eventPages.fetch(request, env, execution)
  if (/^\/privacy-requests(\/|$)/.test(path)) return privacyPages.fetch(request, env, execution)
  return api.fetch(request, env, execution)
}
