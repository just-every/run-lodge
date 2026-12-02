import type { Bindings } from '../auth.server'
import { email, list, now, requireThat, uid, type Data } from './core/types'
import { installerVacancy } from './records/vacancies'

export async function applyFirstRun(env: Bindings, content: Record<string, unknown>) {
  if (content.vacancies === undefined || (Array.isArray(content.vacancies) && !content.vacancies.length)) return
  const db = env.DB
  if (await db.prepare("SELECT 1 FROM l_records WHERE kind='vacancy' LIMIT 1").first()) return
  const manager = email(env.OWNER_EMAIL, 'Owner email')
  const rows = list(content.vacancies, 'Vacancy drafts', 50, (input, index) => {
    requireThat(input && typeof input === 'object' && !Array.isArray(input), `Vacancy draft ${index + 1} must be an object`)
    const vacancy = installerVacancy(input as Data, manager)
    const auditId = uid()
    return [
      { kind: 'vacancy', id: vacancy.id, revision: uid(), value: vacancy },
      { kind: 'audit', id: auditId, revision: uid(), value: {
        id: auditId, at: now(), actor: 'installer', email: 'installer', action: 'vacancy-created', record: 'vacancy:' + vacancy.id,
      } },
    ]
  }).flat()
  // The single statement guards the whole set and records the installer audit with each draft.
  await db.prepare(`INSERT INTO l_records (kind,id,revision,value)
    SELECT value->>'kind',value->>'id',value->>'revision',value->'value' FROM json_each(?)
    WHERE NOT EXISTS (SELECT 1 FROM l_records WHERE kind='vacancy')`)
    .bind(JSON.stringify(rows)).run()
}
