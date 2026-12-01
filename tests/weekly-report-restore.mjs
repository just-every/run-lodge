import assert from 'node:assert/strict'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import policy from '../scripts/installer/portability-policy.mjs'
import { harness } from './harness.mjs'
import { weeklyFixture, weeklyApi } from './weekly-report-flow.mjs'

export async function checkWeeklyRestore(t) {
  const src = await weeklyFixture(); t.after(() => src.close())
  const schedule = await src.enable()
  const monthlyApi = '/api/lodge/reports/monthly'
  const spec = { ...src.spec, firstDate: '2026-11-01' }
  const preview = await src.send(monthlyApi + '/preview', spec, src.owner)
  assert.equal(preview.status, 200)
  const enabled = await src.send(monthlyApi, { ...spec, reviewed: true, enabled: true, reviewKey: preview.value.reviewKey }, src.owner)
  assert.equal(enabled.status, 201)
  await src.tick('2026-11-02T14:00:00.000Z')
  const [monthly] = (await src.send(monthlyApi, undefined, src.owner)).value.schedules
  assert.equal(monthly.attempts.length, 1)
  assert.equal(monthly.attempts[0].status, 'available')
  const attempts = (await src.rows()).find(r => r.id === schedule.id).attempts
  assert.equal(attempts.length, 1); assert.equal(attempts[0].status, 'handed')
  const service = await createPortability({ db: src.db, policy })
  const id = await service.exports.create(); let records
  try {
    while ((await service.exports.advance(id, { maxParts: 16 })).phase === 'building') {}
    records = []; for await (const record of readArchive(await service.exports.download(id))) records.push(record)
  } finally { await service.exports.abort(id) }
  const dst = await harness({ clock: '2026-11-02T14:00:00.000Z', claim: false, bindings: { MAIL_PROVIDER: 'sendgrid', MAIL_API_KEY: 'synthetic-lodge-2' } }); t.after(() => dst.close())
  const target = await createPortability({ db: dst.db, policy }), closing = records.at(-1), imported = await target.imports.create(records[0])
  for (const part of records.filter(r => r.kind === 'part')) await target.imports.uploadPart(imported, part.index, part)
  await target.imports.finalize(imported, { contentHash: closing.contentHash, archiveHash: closing.archiveHash })
  assert.equal((await target.imports.status(imported)).phase, 'complete')
  let owner = await dst.signIn('owner@example.test')
  const restored = (await dst.send(weeklyApi, undefined, owner)).value.schedules.find(r => r.id === schedule.id)
  assert.equal(restored.enabled, false); assert.equal(restored.status, 'withheld')
  assert.deepEqual(restored.attempts, attempts, 'durable period and recipient claims survive restore')
  const [restoredMonthly] = (await dst.send(monthlyApi, undefined, owner)).value.schedules
  assert.deepEqual(restoredMonthly, { ...monthly, enabled: false, status: 'withheld' }, 'all monthly fields and inbox references survive restore with scheduling off')
  const inbox = '/api/lodge/reports/inbox'
  assert.deepEqual((await dst.send(inbox, undefined, owner)).value.reports, [], 'reports reviewed at another installation address stay private')
  assert.equal((await dst.send(inbox + '/' + monthly.attempts[0].id, undefined, owner)).status, 409)
  const before = (await dst.db.prepare('SELECT COUNT(*) AS n FROM rer_mail_development_outbox').first()).n
  await dst.setTime('2026-12-01T14:00:00.000Z')
  await dst.mf.getWorker().then(w => w.scheduled({ scheduledTime: Date.parse('2026-12-01T14:00:00.000Z'), cron: '0 * * * *' }))
  assert.equal((await dst.db.prepare('SELECT COUNT(*) AS n FROM rer_mail_development_outbox').first()).n, before, 'restored schedules cannot send a backlog')
  owner = await dst.signIn('owner@example.test')
  assert.equal((await dst.send(weeklyApi, undefined, owner)).value.schedules.find(r => r.id === schedule.id).attempts.length, 1)
  assert.deepEqual((await dst.send(monthlyApi, undefined, owner)).value.schedules, [restoredMonthly], 'the next due month cannot publish from a restored schedule')
}
