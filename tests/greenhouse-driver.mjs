import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { folderEntries, zip } from './zip.mjs'

export const FIXTURE = 'fixtures/greenhouse-harvest-v3'

export async function greenhousePackage() {
  const entries = await folderEntries(FIXTURE)
  const rows = Object.fromEntries(entries.filter(file => file.name.endsWith('.json')).map(file => [file.name.slice(0, -5), JSON.parse(file.bytes)]))
  const pkg = { source: 'greenhouse', filename: 'juniper-transit-harvest-v3.zip', base64: zip(entries).toString('base64') }
  return { pkg, rows }
}

export async function importGreenhouse(send, pkg, beforeCommit = async () => {}) {
  const post = async (action, body) => {
    const r = await send('/api/lodge/import/' + action, body)
    assert.equal(r.status, 200, JSON.stringify(r.value))
    return r.value
  }
  const start = performance.now()
  const preview = await post('preview', pkg)
  const previewMs = performance.now() - start
  await beforeCommit(preview)
  const applyStart = performance.now()
  let { job } = await post('commit', { ...pkg, fingerprint: preview.plan.fingerprint })
  let requests = 1
  while (job.state !== 'completed') {
    assert.ok(['queued', 'applying'].includes(job.state), JSON.stringify(job))
    assert.ok(requests < 120 && performance.now() - applyStart < 240_000, 'Harvest import did not finish within four minutes')
    const prior = job.checkpoint
    ;({ job } = await post('resume', { id: job.id }))
    assert.ok(job.checkpoint > prior, 'An import resume must progress')
    requests++
  }
  return { preview, job, timeline: { previewMs: Math.round(previewMs), applyMs: Math.round(performance.now() - applyStart), requests } }
}

export async function compareGreenhouse(send, rows, report) {
  const get = async path => {
    const result = await send(path)
    assert.equal(result.status, 200, JSON.stringify(result.value))
    return result.value
  }
  const workspace = await get('/api/lodge/state')
  const archive = {}
  for (const [kind, sourceRows] of Object.entries(rows)) {
    const expected = report.areas[kind]
    assert.equal(expected.input, sourceRows.length, kind)
    assert.equal(expected.input, expected.carried + expected.notCarried, kind)
    assert.equal(report.notCarried.filter(r => r.kind === kind).length, expected.notCarried, kind)
    const records = []
    let next = 0
    do {
      const page = await get('/api/lodge/import/greenhouse?' + new URLSearchParams({ kind, offset: next }))
      assert.equal(page.total, expected.carried, kind)
      records.push(...page.rows)
      next = page.next
    } while (next !== null)
    assert.equal(records.length, expected.carried, kind)
    assert.equal(new Set(records.map(record => record.id)).size, expected.carried, kind)
    const omitted = new Set(report.notCarried.filter(row => row.kind === kind).map(row => row.row))
    const carried = sourceRows.flatMap((data, index) => omitted.has(index + 1) ? [] : [{ data, row: index + 1 }])
    const byRow = new Map(records.map(record => [record.imported.row, record]))
    for (const { data, row } of carried) {
      const record = byRow.get(row)
      assert.equal(record?.imported.sourceId, String(data.id), `${kind} row ${row}`)
      const expectedData = { ...data }
      if (kind === 'attachments') delete expectedData.url
      assert.deepEqual(record.data, expectedData, `${kind} row ${row}`)
    }
    archive[kind] = records
  }

  // Named examples used by the rehearsal driver.
  const sample = [['jobs', 1003], ['candidates', 100001], ['applications', 200002], ['users', 305], ['notes', 350000]]
  for (const [kind, id] of sample) {
    const record = archive[kind].find(r => r.imported.sourceId === String(id))
    assert.deepEqual(record.data, rows[kind].find(r => r.id === id), `${kind}/${id}`)
  }
  assert.equal(workspace.vacancies.filter(v => v.imported?.source === 'greenhouse').length, report.areas.jobs.carried)
  assert.equal(workspace.candidates.filter(c => c.imported?.source === 'greenhouse').length, report.areas.candidates.carried)
  assert.equal(workspace.applications.filter(a => a.imported?.source === 'greenhouse').length + 1, report.areas.applications.carried, 'the jobless prospect is carried only in source history')
  assert.equal(workspace.documents.filter(d => d.imported?.source === 'greenhouse').length, report.areas.attachments.carried)
  assert.equal(workspace.importedHistory.members.filter(m => m.imported?.source === 'greenhouse').length, report.areas.users.carried)
  assert.equal(workspace.vacancies.find(v => v.id === 'greenhouse:job:1003').sourceState, 'closed')
  assert.equal(workspace.vacancies.find(v => v.id === 'greenhouse:job:1003').stages.at(-1).sourceActive, false)
  assert.equal(workspace.applications.find(a => a.id === 'greenhouse:application:200002').disqualifiedAt, '2026-11-17T09:17:00-06:00')
  assert.equal(workspace.applications.find(a => a.id === 'greenhouse:application:200002').outcome, 'rejected')
  assert.equal(workspace.candidates.find(c => c.id === 'greenhouse:candidate:100001').consent.talentPool, false)
  assert.equal(workspace.candidates.find(c => c.id === 'greenhouse:candidate:100002').consent.sourceCanEmail, false)
  assert.equal(workspace.importedHistory.members.find(m => m.id === 'greenhouse:user:305').sourceActive, false)
  assert.equal(workspace.importedHistory.members.filter(m => m.imported?.source === 'greenhouse' && m.sourceActive).length, 10)
  for (const id of [500001, 500002]) {
    const file = await send('/api/lodge/download/document/greenhouse:attachment:' + id)
    assert.equal(file.status, 200)
    assert.equal(file.text, await readFile(FIXTURE + '/attachments/' + id, 'utf8'))
    const metadata = archive.attachments.find(r => r.data.id === id).data
    const { url, ...source } = rows.attachments.find(r => r.id === id)
    assert.deepEqual(metadata, source)
  }
  return { workspace, sample }
}
