import { withFirstRun, type FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from '../auth.server'
import { careersBrand } from './careers/brand'
import { load, save } from './core/store'
import { Fault, list, requireThat, type Actor, type Data } from './core/types'
import { applicantTextIsSet, business } from './records/people'
import { vacancy } from './records/vacancies'

const claimedOwner = (db: D1Database) => db.prepare(`
  SELECT o.id, o.version, o.email, o.display_name AS name
  FROM oa_bootstrap b JOIN oa_operators o ON o.id = b.claim_id
  WHERE b.singleton = 1 AND o.role = 'owner' AND o.status = 'active'
`).first<{ id: string; version: number; email: string; name: string }>()

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
  const db = env.DB, state = await load(db)
  if (state.find('business', 'main')) return
  const owner = await claimedOwner(db)
  requireThat(owner, 'Claim the installation owner before applying company setup', 409)
  if (state.find('member', owner.email)) return

  // These native record writers need an owner for validation and to assign drafts.
  // The audit identifies the installer. The transaction checks the claimed owner.
  const installer: Actor = { ...owner, id: 'installer', session: '', owner: true, roles: [], agent: false }
  business(state, installer, {
    name: content.name, timeZone: content.timeZone, currency: content.currency,
    privacyNotice: applicantTextIsSet(env.APPLICANT_PRIVACY_NOTICE) ? env.APPLICANT_PRIVACY_NOTICE : undefined,
    accommodationContact: applicantTextIsSet(env.ACCOMMODATION_CONTACT) ? env.ACCOMMODATION_CONTACT : undefined,
    retentionDays: env.APPLICANT_RETENTION_DAYS,
  })
  if (!state.find('careers-brand', 'main') && (content.about || content.website)) {
    careersBrand(state, installer, {
      intro: content.about, website: content.website,
      primaryColor: '#161e28', backgroundColor: '#f3f8fe', textColor: '#161e28',
    })
  }
  if (content.vacancies !== undefined && !state.scan('vacancy').length) {
    list(content.vacancies, 'Company vacancy drafts', 20, (item, index) => {
      requireThat(item && typeof item === 'object' && !Array.isArray(item), `Company vacancy draft ${index + 1} must be an object`)
      const { name, location, description, compensation, headcount, workMode, employmentType } = item as Data
      return vacancy(state, installer, { title: name, location, description, compensation, headcount, workMode, employmentType })
    })
  }

  try {
    // Provisioning explicitly completed installation setup for the claimed owner.
    // Keep the profile, drafts, audits and Base's completion marker atomic.
    await save(db, state, null, [
      db.prepare(`INSERT INTO l_guard SELECT CASE WHEN EXISTS (
        SELECT 1 FROM oa_bootstrap b JOIN oa_operators o ON o.id = b.claim_id
        WHERE b.singleton = 1 AND o.id = ? AND o.version = ? AND o.email = ? AND o.role = 'owner' AND o.status = 'active'
      ) THEN 1 ELSE 0 END`).bind(owner.id, owner.version, owner.email),
      db.prepare('INSERT INTO oa_first_run (singleton, completed_by, completed_at) VALUES (1, ?, ?) ON CONFLICT(singleton) DO NOTHING').bind(owner.id, Date.now()),
    ])
  } catch (error) {
    // A concurrent installer or the owner can win the fenced business insert.
    if (!(error instanceof Fault) || error.status !== 409 ||
        !await db.prepare("SELECT 1 FROM l_records WHERE kind = 'business' AND id = 'main'").first()) throw error
  }
}

export function withLodgeFirstRun(worker: ExportedHandler<Bindings>, content: FirstRunContent | undefined): ExportedHandler<Bindings> {
  if (!content) return worker
  const configured = withFirstRun(worker, { content, apply: applyFirstRun })
  let claimed = false
  async function handler(env: Bindings) {
    if (env.RER_DEMO === '1') return worker
    // Bootstrap requests must reach native auth before the installer can assign
    // the owner membership or complete setup. The next request applies the hook.
    claimed ||= Boolean(await claimedOwner(env.DB))
    return claimed ? configured : worker
  }
  return {
    ...worker,
    async fetch(request, env, execution) { return (await handler(env)).fetch!(request, env, execution) },
    async scheduled(controller, env, execution) { return (await handler(env)).scheduled!(controller, env, execution) },
  }
}
