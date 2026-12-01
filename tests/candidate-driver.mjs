// Shared HTTP and browser driver; each public-door journey retains its own assertions.
import assert from "node:assert/strict"
import { businessHarness } from "./harness.mjs"
import { careersJob } from "./careers-driver.mjs"
import { browserWidths } from "./browser-widths.mjs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { readDevKey, signInAs } from "../src/modules/operator-auth/dev/sign-in-as.mjs"
import { session } from "./browser-journey.mjs"
import { resumeFiles, unreadableResume } from "./resume-fixtures.mjs"

const form = fields => { const body = new FormData(); for (const [key, value] of Object.entries(fields)) body.set(key, value); return body }

// CAND-001 extends the receipt and PRIV-001 doors with native email identity.
// Only the harness mail provider edge is replaced; every account and record is real.
export async function checkCandidate() {
  const h = await businessHarness()
  try {

    const job = await careersJob(h.command, 'Residential site lead')
    const apply = async (name, email) => {
      const result = await h.send('/jobs/' + job.slug, form({ name, email, phone: '+1 555 0101', noticeVersion: '1', consent: 'yes', coverNote: 'Original application evidence.' }))
      assert.equal(result.status, 200, result.text)
      return { receipt: result.text.match(/LDG-[A-F0-9]{8}/)[0], recovery: result.text.match(/data-recovery-code>([a-f0-9]{64})</)[1] }
    }
    const alice = await apply('Alice Candidate', 'alice-candidate@example.test')
    const bob = await apply('Bob Candidate', 'bob-candidate@example.test')
    const base = '/candidate/receipts/' + alice.receipt
    const other = '/candidate/receipts/' + bob.receipt
    const missing = '/candidate/receipts/LDG-00000000'
    const invite = async email => {
      const result = await h.send('/auth/invite', { email, displayName: 'Candidate native identity', role: 'member', returnTo: '/candidate' }, h.owner)
      assert.equal(result.status, 202, result.text)
      const rows = await h.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence DESC').all()
      const mail = rows.results.map(row => JSON.parse(row.message)).find(message => message.to.includes(email))
      assert.ok(mail, 'native invitation is delivered to the mail edge')
      const token = new URL(mail.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
      const confirmed = await h.send('/auth/confirm', { token })
      assert.equal(confirmed.status, 303, confirmed.text)
      assert.ok(confirmed.cookie)
      return confirmed.cookie
    }
    const cookie = await invite('alice-candidate@example.test')
    const bobCookie = await invite('bob-candidate@example.test')
    assert.ok(!(await h.state()).members.some(member => member.email === 'alice-candidate@example.test'), 'Base membership grants no Lodge hiring role')
    assert.equal((await h.send('/api/lodge/state', undefined, cookie)).status, 403)
    assert.equal((await h.send('/api/lodge/command/vacancy', { title: 'Forbidden' }, cookie)).status, 403)
    for (const path of ['/candidate', base, base + '/requests']) {
      const unsigned = await h.send(path)
      assert.equal(unsigned.status, 401)
      assert.match(unsigned.text, /href="[^"]*signin/)
    }
    const signedIn = await h.signIn('alice-candidate@example.test')
    const list = await h.send('/candidate', undefined, signedIn)
    assert.equal(list.status, 200)
    assert.ok(list.text.includes(base)); assert.ok(!list.text.includes(bob.receipt))
    const original = await h.send(base, undefined, cookie)
    assert.equal(original.status, 200)
    assert.ok(original.text.includes(alice.receipt))
    assert.match(original.text, /Your privacy requests/)
    assert.ok(original.text.includes(base + '/requests'))
    const recovered = await h.send('/jobs/receipt', form({ code: alice.recovery }))
    assert.equal(recovered.status, 200)
    assert.ok(recovered.text.includes(alice.receipt))
    assert.ok(!recovered.text.includes(base + '/requests'), 'possession recovery stays receipt-only')

    const rows = async () => (await h.db.prepare('SELECT kind,id,revision,value FROM l_records ORDER BY kind,id').all()).results
    const beforeRefusal = await rows()
    for (const suffix of ['', '/requests', '/requests/synthetic-lodge-1']) {
      const [known, unknown] = await Promise.all([h.send(other + suffix, undefined, cookie), h.send(missing + suffix, undefined, cookie)])
      assert.equal(known.status, 404); assert.equal(unknown.status, 404)
      assert.equal(known.text, unknown.text, 'another valid receipt and an unknown receipt have the same refusal')
    }
    for (const path of [other, missing]) assert.equal((await h.send(path + '/requests', form({ type: 'access' }), cookie)).status, 404)
    assert.deepEqual(await rows(), beforeRefusal, 'refused receipt and request reads/posts save nothing')
    const requestForm = await h.send(base + '/requests', undefined, cookie)
    assert.equal(requestForm.status, 200)
    assert.equal((await h.send(base + '/requests', form({ type: 'correction' }), cookie)).status, 400)
    assert.equal((await h.send(base + '/requests', form({ type: 'access' }), cookie, { origin: 'https://foreign.example.test' })).status, 403)
    const workspace = await h.state()
    const application = workspace.applications.find(app => app.id === workspace.receipts.find(receipt => receipt.id === alice.receipt).application)
    const person = workspace.candidates.find(candidate => candidate.id === application.candidate)
    await h.command('hold', { candidate: person.id, reason: 'Pending employment claim' })
    const evidenceBefore = await rows()
    const requests = {}
    for (const type of ['access', 'deletion', 'correction']) {
      const sent = await h.send(base + '/requests', form({ type, details: type === 'correction' ? 'Please correct my phone to +1 555 0199.' : '', name: 'Forged identity', email: 'bob-candidate@example.test', receipt: bob.receipt }), cookie)
      assert.equal(sent.status, 303, sent.text)
      const location = sent.headers.get('location')
      assert.ok(location.startsWith(base + '/requests/'), location)
      const status = await h.send(location, undefined, cookie)
      assert.equal(status.status, 200)
      for (const text of [/Your privacy request/, /Verified/, /Acknowledged/, /Answer due by/, /Being processed/]) assert.match(status.text, text)
      const record = (await h.state()).dataRequests.find(request => request.id === location.split('/').at(-1))
      assert.equal(record.candidate, person.id)
      assert.deepEqual(record.requester, { name: person.name, email: person.email })
      assert.equal(record.identity.verified, true)
      const due = new Date(Date.parse(record.receivedAt + 'T00:00:00Z') + 45 * 86400000).toISOString().slice(0, 10)
      assert.equal(record.dueOn, due); assert.ok(status.text.includes(due))
      assert.equal((await h.send(location, undefined, bobCookie)).status, 404)
      assert.equal((await h.send(other + '/requests/' + record.id, undefined, bobCookie)).status, 404)
      assert.equal((await h.send(location)).status, 401)
      requests[type] = { record, location }
    }
    const evidenceKinds = new Set(['candidate', 'application', 'receipt', 'document', 'hold'])
    assert.deepEqual((await rows()).filter(row => evidenceKinds.has(row.kind)), evidenceBefore.filter(row => evidenceKinds.has(row.kind)), 'requests preserve original evidence and holds, without edits or erasure')
    await h.command('extend-data-request', { id: requests.access.record.id, days: 10, reason: 'Archived files need retrieval' })
    assert.match((await h.send(requests.access.location, undefined, cookie)).text, /Archived files need retrieval/)
    assert.equal((await h.send('/api/lodge/download/candidate/' + person.id + '?request=' + requests.access.record.id, undefined, h.owner)).status, 200)
    assert.match((await h.send(requests.access.location, undefined, cookie)).text, /Completed[\s\S]*Export provided/)
    assert.equal((await h.send('/api/lodge/delete-candidate', { candidate: person.id, confirm: person.name, reason: 'Applicant request' }, h.owner)).status, 409)
    await h.command('refuse-data-request', { id: requests.deletion.record.id, basis: 'legal-hold', explanation: 'An employment claim requires us to retain these records.' })
    assert.match((await h.send(requests.deletion.location, undefined, cookie)).text, /Refused[\s\S]*employment claim/)
    // Staff own correction fulfilment; submission itself has changed no evidence.
    await h.command('complete-data-request', { id: requests.correction.record.id, outcome: 'Correction reviewed; original submitted evidence retained.' })
    assert.match((await h.send(requests.correction.location, undefined, cookie)).text, /Completed[\s\S]*Correction reviewed/)
    await h.command('correct-candidate', { id: person.id, name: person.name, email: 'alice-current@example.test', phone: person.phone, reason: 'Applicant proved their new email' })
    assert.equal((await h.send(base, undefined, cookie)).status, 404, 'the former email no longer owns the live canonical candidate')
    const currentCookie = await invite('alice-current@example.test')
    assert.equal((await h.send(base, undefined, currentCookie)).status, 200)
    await h.db.prepare('UPDATE oa_sessions SET expires_at=0 WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind('alice-current@example.test').run()
    const beforeExpired = await rows()
    for (const path of ['/candidate', base, base + '/requests', requests.access.location]) assert.equal((await h.send(path, undefined, currentCookie)).status, 401, 'expired native sessions cannot use candidate pages')
    assert.equal((await h.send(base + '/requests', form({ type: 'access' }), currentCookie)).status, 401)
    assert.deepEqual(await rows(), beforeExpired, 'expired-session reads and submission save nothing')
  } finally { await h.close() }
}

/** A fresh submitted application with a native candidate identity, no staff role. */
export async function candidateFixture() {
  const h = await businessHarness()
  try {

    const job = await careersJob(h.command, 'Residential account coordinator')
    const apply = async (name, email) => {
      const r = await h.send('/jobs/' + job.slug, form({ name, email, noticeVersion: '1', consent: 'yes', coverNote: 'Original evidence synthetic-lodge-1' }))
      assert.equal(r.status, 200, r.text)
      const receipt = r.text.match(/LDG-[A-F0-9]{8}/)[0]
      const workspace = await h.state(), app = workspace.applications.find(a => a.id === workspace.receipts.find(r => r.id === receipt).application)
      return { receipt, app, person: workspace.candidates.find(p => p.id === app.candidate), path: '/candidate/receipts/' + receipt }
    }
    const invite = async email => {
      assert.equal((await h.send('/auth/invite', { email, displayName: 'Candidate', role: 'member', returnTo: '/candidate' }, h.owner)).status, 202)
      const mail = await latestMail(h, email)
      const token = new URL(mail.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
      const confirmed = await h.send('/auth/confirm', { token })
      assert.equal(confirmed.status, 303)
      return confirmed.cookie
    }
    const alice = await apply('Avery Hudson', 'account-alice@example.test'), bob = await apply('Blair Okafor', 'account-bob@example.test')
    const cookie = await invite(alice.person.email), bobCookie = await invite(bob.person.email)
    return { h, job, alice, bob, cookie, bobCookie }
  } catch (e) { await h.close(); throw e }
}
export async function latestMail(h, address) {
  const rows = await h.db.prepare('SELECT message FROM rer_mail_development_outbox ORDER BY sequence DESC').all()
  const mail = rows.results.map(r => JSON.parse(r.message)).find(m => m.to.includes(address))
  assert.ok(mail, 'mail reached only the provider network edge')
  return mail
}
export { form as candidateForm }

const originalScan = { name: 'resume_scan.jpg', mediaType: 'image/jpeg', bytes: Buffer.from([255, 216, 255, 0, 128, 10]) }

function attachResume(h, app, file) {
  return h.command('document', { application: app.id, kind: 'resume', name: file.name, mediaType: file.mediaType, base64: file.bytes.toString('base64') })
}

function replacementUpload(request, file) {
  const data = form({ request })
  data.set('resume', new Blob([file.bytes], { type: file.mediaType }), file.name)
  return data
}

async function checkReplacementResume({ h, alice, bob, cookie, bobCookie, admin, manager, interviewer, agent, rows }) {
  const path = alice.path + '/account', upload = path + '/replacement-resume'
  const employer = '/candidate/employer/' + alice.app.id, requestPath = employer + '/replacement-resume'
  const original = await attachResume(h, alice.app, originalScan)
  const other = await attachResume(h, bob.app, originalScan)
  const [pdf] = resumeFiles(alice.person.name, alice.person.email, 'replacement')
  const download = id => '/api/lodge/download/document/' + id
  assert.match((await h.send(employer, undefined, admin)).text, /Request replacement resume/)
  for (const denied of [manager, interviewer, agent, cookie])
    assert.equal((await h.send(requestPath, form({ original: original.id }), denied)).status, 403)
  assert.equal((await h.send(requestPath, form({ original: other.id }), admin)).status, 404)
  assert.equal((await h.send(requestPath, form({ original: original.id }), admin, { origin: 'https://foreign.example.test' })).status, 403)
  const requested = await h.send(requestPath, form({ original: original.id }), admin)
  assert.equal(requested.status, 303, requested.text)
  assert.equal(requested.headers.get('location'), employer)
  assert.equal((await h.send(requestPath, form({ original: original.id }), admin)).status, 409)
  const app = (await h.state()).applications.find(a => a.id === alice.app.id)
  const [request] = app.candidateAccount.resumeRequests
  assert.equal(request.original, original.id)
  assert.ok(request.at && request.by)
  const shown = await h.send(path, undefined, cookie)
  assert.match(shown.text, /Readable PDF resume requested/)
  assert.ok(shown.text.includes(request.id))
  assert.ok(!shown.text.includes(original.name) && !shown.text.includes(original.id))
  assert.match((await h.send(employer, undefined, admin)).text, /Awaiting replacement resume/)
  assert.ok(!(await h.send(bob.path + '/account', undefined, bobCookie)).text.includes('Readable PDF resume requested'))
  const before = await rows()
  for (const [url, identity, status, headers] of [
    [upload, bobCookie, 404],
    [bob.path + '/account/replacement-resume', bobCookie, 404],
    [upload, '', 401],
    [upload, cookie, 403, { origin: 'https://foreign.example.test' }],
  ]) assert.equal((await h.send(url, replacementUpload(request.id, pdf), identity, headers)).status, status)
  assert.equal((await h.send(upload, replacementUpload(request.id, unreadableResume), cookie)).status, 400)
  assert.equal((await h.send(upload, replacementUpload(request.id, { ...pdf, bytes: Buffer.alloc(1_000_001) }), cookie)).status, 413)
  assert.deepEqual(await rows(), before, 'refused uploads save neither documents nor answers')

  const attempts = await Promise.all([0, 1].map(() => h.send(upload, replacementUpload(request.id, pdf), cookie)))
  assert.deepEqual(attempts.map(r => r.status).sort(), [303, 409], 'one concurrent upload commits')
  assert.equal((await h.send(upload, replacementUpload(request.id, pdf), cookie)).status, 409, 'a later replay is refused')
  const updated = await h.state()
  const { submission } = updated.applications.find(a => a.id === app.id).candidateAccount.resumeRequests[0]
  assert.ok(submission.at && submission.by)
  assert.deepEqual(updated.documents.filter(d => d.application === app.id).map(d => d.id).sort(), [original.id, submission.document].sort())
  const received = await h.send(path, undefined, cookie)
  assert.match(received.text, /Replacement resume received/)
  assert.doesNotMatch(received.text, /Send replacement resume/)
  const employerPage = await h.send(employer, undefined, admin)
  assert.match(employerPage.text, /Replacement resume received/)
  for (const [id, file] of [[original.id, originalScan], [submission.document, pdf]]) {
    assert.ok(employerPage.text.includes(download(id)))
    const response = await h.mf.dispatchFetch(h.origin + download(id), { headers: { cookie: admin } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), file.mediaType)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), file.bytes)
    assert.equal((await h.send(download(id), undefined, interviewer)).status, 404)
    assert.equal((await h.send(download(id), undefined, bobCookie)).status, 403)
  }
  for (const action of ['candidate-resume-requested', 'candidate-resume-received']) {
    const { events } = (await h.send('/api/lodge/audit?action=' + action, undefined, h.owner)).value
    assert.equal(events.length, 1)
    assert.equal(events[0].request, request.id)
    assert.ok(events[0].actor && events[0].at)
  }
  const after = await rows()
  for (const kind of ['document', 'blob', 'receipt']) {
    const prior = before.filter(r => r.kind === kind)
    assert.deepEqual(after.filter(r => prior.some(p => p.kind === r.kind && p.id === r.id)), prior, 'preserves original ' + kind + ' rows')
  }
  return { upload, request: request.id, pdf, documentIds: [original.id, submission.document] }
}

export async function checkCandidateAccount() {
  const { h, alice, bob, cookie, bobCookie } = await candidateFixture()
  try {
    const path = alice.path + '/account'
    const rows = async () => (await h.db.prepare('SELECT kind,id,revision,value FROM l_records ORDER BY kind,id').all()).results
    const initial = await rows()
    const generic = await h.send('/auth/email', { email: bob.person.email }, cookie)
    const unknownGeneric = await h.send('/auth/email', { email: 'synthetic-lodge-unknown@example.test' }, cookie)
    assert.equal(generic.status, 403); assert.equal(generic.text, unknownGeneric.text, 'generic email door never reveals account existence')
    for (const address of [bob.person.email, 'synthetic-lodge-unknown@example.test']) assert.equal((await h.send('/auth/email', { email: address })).status, 401)
    assert.match((await h.send(path, undefined, cookie)).text, /No progress update shared yet/)
    for (const suffix of ['/account', '/email/confirm']) {
      const other = await h.send(bob.path + suffix, undefined, cookie), absent = await h.send('/candidate/receipts/LDG-00000000' + suffix, undefined, cookie)
      assert.equal(other.status, 404); assert.equal(other.text, absent.text)
    }
    for (const suffix of ['answer', 'preferences', 'withdraw', 'email']) {
      assert.equal((await h.send(bob.path + '/account/' + suffix, form({}), cookie)).status, 404)
      assert.equal((await h.send(path + '/' + suffix, form({}), '', {})).status, 401)
      assert.equal((await h.send(path + '/' + suffix, form({}), cookie, { origin: 'https://foreign.example.test' })).status, 403)
    }
    assert.deepEqual(await rows(), initial, 'refusals save nothing')
    const interviewer = await h.member('synthetic-lodge-1@example.test', ['interviewer'])
    await h.command('candidate-progress', { application: alice.app.id, progress: 'In review' }, interviewer, 403)
    assert.equal((await h.send('/candidate/employer/' + alice.app.id, undefined, cookie)).status, 403)
    const manager = await h.member('synthetic-lodge-manager@example.test', ['manager'])
    const admin = await h.member('synthetic-lodge-admin@example.test', ['admin'])
    const agent = await h.member('synthetic-lodge-agent@example.test', ['admin'], 'Agent', { agent: true, actsFor: 'owner@example.test' })
    for (const denied of [manager, interviewer, agent, cookie]) {
      assert.equal((await h.send('/candidate/employer/' + alice.app.id, undefined, denied)).status, 403)
      assert.equal((await h.send('/candidate/employer/' + alice.app.id, form({ progress: 'Offer', request: 'Forged request' }), denied)).status, 403)
      await h.command('candidate-progress', { application: alice.app.id, progress: 'Offer', request: 'Forged request' }, denied, 403)
    }
    assert.equal((await h.send('/candidate/employer/' + alice.app.id, form({ progress: 'In review', message: 'Your application is being reviewed.', request: 'When could you start?' }), admin)).status, 303)
    const publishedAudit = (await h.send('/api/lodge/audit?action=candidate-progress-published', undefined, h.owner)).value.events.at(-1)
    assert.ok(publishedAudit.actor && publishedAudit.at && publishedAudit.requested)
    assert.equal(publishedAudit.email, 'synthetic-lodge-admin@example.test')
    const app = (await h.state()).applications.find(a => a.id === alice.app.id), request = app.candidateAccount.requests[0]
    assert.ok(app.candidateAccount.publishedBy && app.candidateAccount.publishedAt && request.by && request.at)
    const shown = await h.send(path, undefined, cookie)
    assert.match(shown.text, /In review/); assert.match(shown.text, /When could you start/)
    assert.ok(!shown.text.includes(alice.app.stage)); assert.ok(!shown.text.includes('Original evidence synthetic-lodge-1'))
    assert.equal((await h.send(path + '/answer', form({ request: request.id, answer: 'Two weeks after notice.' }), cookie)).status, 303)
    assert.equal((await h.send(path + '/answer', form({ request: request.id, answer: 'Overwrite' }), cookie)).status, 409)
    assert.equal((await h.send(bob.path + '/account/answer', form({ request: request.id, answer: 'Forged' }), bobCookie)).status, 404)
    assert.match((await h.send('/candidate/employer/' + alice.app.id, undefined, h.owner)).text, /Two weeks after notice/)
    const replacement = await checkReplacementResume({ h, alice, bob, cookie, bobCookie, admin, manager, interviewer, agent, rows })
    // Explicitly grant, then withdraw; a prepared approved email must not retain stale permission.
    assert.equal((await h.send(path + '/preferences', form({ preference: 'email', talentPool: 'yes' }), cookie)).status, 303)
    assert.ok((await h.send('/api/lodge/talent?q=Avery', undefined, h.owner)).value.matches.some(m => m.candidate === alice.person.id))
    const prepared = await h.command('message', { application: alice.app.id, purpose: 'reminder', subject: 'Follow up', body: 'synthetic-lodge-1' })
    const approval = await h.command('request-message-approval', { id: prepared.id, approver: 'owner@example.test' })
    await h.command('decide-approval', { id: approval.id, decision: 'approved', reason: 'Reviewed', version: approval.version })
    assert.equal((await h.send('/api/lodge/download/message/' + prepared.id, undefined, h.owner)).status, 200)
    assert.equal((await h.send(path + '/preferences', form({ preference: 'none', talentPool: '' }), cookie)).status, 303)
    assert.equal((await h.send('/api/lodge/download/message/' + prepared.id, undefined, h.owner)).status, 409, 'later email preparation rechecks withdrawn permission')
    await h.command('message', { application: alice.app.id, purpose: 'reminder', subject: 'Refused', body: 'synthetic-lodge-2' }, h.owner, 409)
    assert.ok(!(await h.send('/api/lodge/talent?q=Avery', undefined, h.owner)).value.matches.some(m => m.candidate === alice.person.id), 'talent-pool withdrawal applies immediately')
    const preferencesPage = await h.send(path, undefined, cookie)
    assert.match(preferencesPage.text, /value="none" selected/)
    assert.ok(!preferencesPage.text.includes('value="yes" checked'), 'reloaded page shows withdrawn consent')
    const preferenceEvents = (await h.send('/api/lodge/audit?action=candidate-preferences-changed', undefined, h.owner)).value.events
    assert.deepEqual(preferenceEvents.map(e => [e.preference, e.talentPool]), [['email', true], ['none', false]], 'audit records the explicit grant and withdrawal choices')
    assert.ok(preferenceEvents.every(e => e.actor && e.at))
    let state = await h.state()
    assert.equal(state.candidates.find(c => c.id === alice.person.id).contactPreference.preference, 'none')
    assert.equal(state.candidates.find(c => c.id === alice.person.id).consent.talentPool, false)
    await h.command('hold', { candidate: alice.person.id, reason: 'Retain original evidence synthetic-lodge-1' })
    const hold = (await rows()).filter(r => r.kind === 'hold')
    const oldCookie = await h.signIn(alice.person.email)
    assert.equal((await h.send('/auth/magic-link', { email: alice.person.email })).status, 202)
    const oldLogin = new URL((await latestMail(h, alice.person.email)).text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
    await h.db.prepare('UPDATE oa_sessions SET created_at=? WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(Date.now() - 16 * 60000, alice.person.email).run()
    assert.equal((await h.send(path + '/email', form({ email: 'synthetic-lodge-recent@example.test' }), cookie)).status, 409, 'recent sign-in required before requesting a change')
    await h.db.prepare('UPDATE oa_sessions SET created_at=? WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(Date.now(), alice.person.email).run()
    // A native identity arriving after the request must not split canonical and native email.
    const conflictEmail = 'synthetic-lodge-conflict@example.test'
    assert.equal((await h.send(path + '/email', form({ email: conflictEmail }), cookie)).status, 200)
    const conflictLink = new URL((await latestMail(h, conflictEmail)).text.match(/http:\/\/\S+/)[0])
    assert.equal((await h.send('/auth/invite', { email: conflictEmail, displayName: 'Separate identity', role: 'member' }, h.owner)).status, 202)
    const conflictRows = await rows()
    assert.equal((await h.send(conflictLink.pathname, form({ token: conflictLink.searchParams.get('token') }), cookie)).status, 409)
    assert.deepEqual(await rows(), conflictRows, 'conflicting native identity rolls back the entire candidate change')
    assert.equal((await h.db.prepare('SELECT email FROM oa_operators WHERE email=?').bind(alice.person.email).first()).email, alice.person.email)
    await h.db.prepare("UPDATE l_records SET value=json_set(value,'$.at',?) WHERE kind='candidate-email-change' AND id=?").bind(new Date(Date.now() - 61000).toISOString(), alice.person.id).run()
    const originalReceipt = (await rows()).find(r => r.kind === 'receipt' && r.id === alice.receipt)
    const newEmail = 'account-new@example.test'
    const start = await h.send(path + '/email', form({ email: newEmail }), cookie)
    assert.equal(start.status, 200, start.text)
    assert.match(start.text, /handed to the mail provider/)
    assert.equal((await h.state()).candidates.find(c => c.id === alice.person.id).email, alice.person.email)
    const mail = await latestMail(h, newEmail), link = new URL(mail.text.match(/http:\/\/\S+/)[0]), token = link.searchParams.get('token')
    const pendingRows = await rows()
    const exported = await h.send('/api/lodge/download/candidate/' + alice.person.id, undefined, h.owner)
    assert.equal(exported.status, 200)
    const pending = pendingRows.find(r => r.kind === 'candidate-email-change' && r.id === alice.person.id)
    assert.ok(!exported.text.includes(token) && !exported.text.includes(JSON.parse(pending.value).hash), 'verification capabilities stay out of candidate exports')
    assert.ok(!pendingRows.some(r => r.value.includes(token)), 'only the token digest is kept')
    assert.equal((await h.send(link.pathname + link.search, undefined, cookie)).status, 200, 'GET is a read-only preview')
    assert.equal((await h.send(link.pathname, form({ token }), bobCookie)).status, 404)
    assert.equal((await h.send(link.pathname, form({ token: '0'.repeat(64) }), cookie)).status, 404)
    assert.equal((await h.send(path + '/email', form({ email: newEmail }), cookie)).status, 429)
    await h.db.prepare('UPDATE oa_sessions SET created_at=? WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(Date.now() - 16 * 60000, alice.person.email).run()
    assert.equal((await h.send(link.pathname, form({ token }), cookie)).status, 409, 'confirmation also needs a recent native sign-in')
    await h.db.prepare('UPDATE oa_sessions SET created_at=? WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(Date.now(), alice.person.email).run()
    const confirms = await Promise.all([h.send(link.pathname, form({ token }), cookie), h.send(link.pathname, form({ token }), cookie)])
    assert.equal(confirms.filter(r => r.status === 303).length, 1, 'one winner for concurrent use')
    assert.ok(confirms.every(r => [303, 404, 409].includes(r.status)))
    assert.equal((await h.db.prepare('SELECT email FROM oa_operators WHERE email=?').bind(newEmail).first()).email, newEmail)
    assert.ok(!(await rows()).some(r => r.kind === 'candidate-email-change' && r.id === alice.person.id))
    const notice = await latestMail(h, alice.person.email)
    assert.match(notice.subject, /Your Lodge email was changed/)
    assert.ok(!notice.text.includes(newEmail), 'old-inbox notice discloses no replacement address')
    assert.equal((await h.send('/auth/confirm', { token: oldLogin })).status, 400, 'old unconsumed login links end')
    assert.equal((await h.send(path, undefined, oldCookie)).status, 401, 'other old-address sessions ended')
    assert.equal((await h.send(path, undefined, cookie)).status, 200, 'confirming account now owns the verified new email')
    assert.equal((await h.send(link.pathname, form({ token }), cookie)).status, 404, 'single-use confirmation')
    assert.equal((await h.state()).candidates.find(c => c.id === alice.person.id).email, newEmail)
    const notices = (await h.db.prepare('SELECT message FROM rer_mail_development_outbox').all()).results.map(r => JSON.parse(r.message)).filter(m => m.subject === 'Your Lodge email was changed' && m.to.includes(alice.person.email))
    assert.equal(notices.length, 1, 'successful change notifies the former inbox once, including concurrent confirmation and replay')
    assert.deepEqual((await rows()).find(r => r.kind === 'receipt' && r.id === alice.receipt), originalReceipt)
    assert.equal((await h.send(path + '/email', form({ email: bob.person.email }), cookie)).status, 409)
    // Expired challenge and expired sign-in each refuse without applying the email change.
    assert.equal((await h.send(path + '/email', form({ email: 'expired-account@example.test' }), cookie)).status, 200)
    const expiredMail = await latestMail(h, 'expired-account@example.test'), expiredLink = new URL(expiredMail.text.match(/http:\/\/\S+/)[0])
    await h.db.prepare("UPDATE l_records SET value=json_set(value,'$.expiresAt',0) WHERE kind='candidate-email-change'").run()
    assert.equal((await h.send(expiredLink.pathname, form({ token: expiredLink.searchParams.get('token') }), cookie)).status, 404)
    assert.equal((await h.send(path + '/withdraw', form({}), cookie)).status, 400)
    assert.equal((await h.send(path + '/preferences', form({ preference: 'email', talentPool: '' }), cookie)).status, 303)
    const message = await h.command('message', { application: alice.app.id, purpose: 'reminder', subject: 'Follow up', body: 'A pending reminder synthetic-lodge-1' })
    const task = await h.command('task', { application: alice.app.id, note: 'synthetic-lodge-1 pending follow-up', due: new Date(Date.now() + 86400000).toISOString().slice(0, 10) })
    const job = (await h.state()).vacancies.find(v => v.id === alice.app.vacancy)
    const interview = await h.command('interview', { application: alice.app.id, planItem: job.plan[0].id, participants: ['owner@example.test'], slots: [new Date(Date.now() + 7 * 86400000).toISOString()], durationMinutes: 30 })
    assert.equal(task.status, 'open'); assert.equal(interview.status, 'proposed')
    assert.equal((await h.send(path + '/withdraw', form({ confirm: 'yes' }), cookie)).status, 303)
    state = await h.state()
    const withdrawn = state.applications.find(a => a.id === alice.app.id)
    assert.equal(withdrawn.status, 'withdrawn'); assert.equal(withdrawn.coverNote, alice.app.coverNote)
    assert.equal(withdrawn.candidateAccount.requests[0].answer, 'Two weeks after notice.')
    assert.equal(state.messages.find(m => m.id === message.id).cancelled, true)
    assert.equal(state.tasks.find(t => t.id === task.id).status, 'cancelled')
    assert.equal(state.interviews.find(iv => iv.id === interview.id).status, 'cancelled')
    assert.equal(state.tasks.filter(t => t.application === alice.app.id && t.status === 'open').length, 0)
    assert.deepEqual((await rows()).filter(r => r.kind === 'hold'), hold, 'withdrawal preserves holds')
    await h.command('message', { application: alice.app.id, purpose: 'reminder', subject: 'No', body: 'No continued sequence' }, h.owner, 409)
    assert.equal((await h.send(path + '/answer', form({ request: request.id, answer: 'Late' }), cookie)).status, 409)
    assert.match((await h.send(path, undefined, cookie)).text, /Withdrawn/)
    const mailCount = (await h.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').first()).n
    await h.mf.getWorker().then(worker => worker.scheduled({ scheduledTime: Date.now(), cron: '0 * * * *' }))
    assert.equal((await h.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').first()).n, mailCount)
    await h.db.prepare('UPDATE oa_sessions SET expires_at=0 WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(newEmail).run()
    assert.equal((await h.send(path, undefined, cookie)).status, 401)
    assert.equal((await h.send(path + '/preferences', form({ preference: 'email' }), cookie)).status, 401)
    assert.equal((await h.send(replacement.upload, replacementUpload(replacement.request, replacement.pdf), cookie)).status, 401)
    const beforeHeldErasure = await rows()
    assert.equal((await h.send('/api/lodge/delete-candidate', { candidate: alice.person.id, confirm: alice.person.name, reason: 'Applicant request' }, h.owner)).status, 409)
    assert.deepEqual(await rows(), beforeHeldErasure, 'hold refuses erasure without losing the pending challenge or evidence')
    await h.command('release-hold', { id: JSON.parse(hold[0].value).id, reason: 'Claim resolved' })
    const erased = await h.send('/api/lodge/delete-candidate', { candidate: alice.person.id, confirm: alice.person.name, reason: 'Applicant request' }, h.owner)
    assert.equal(erased.status, 200, erased.text)
    assert.ok(!(await rows()).some(r => ['document', 'blob'].includes(r.kind) && replacement.documentIds.includes(r.id)), 'erasure removes both resume originals')
    assert.ok(!(await rows()).some(r => r.kind === 'candidate-email-change' && r.id === alice.person.id))
    const erasedAudit = await h.send('/api/lodge/audit', undefined, h.owner)
    for (const address of [alice.person.email, newEmail, 'expired-account@example.test']) assert.ok(!erasedAudit.text.includes(address), 'erasure removes both addresses and the unconfirmed address from retained audit text')
    const fact = erasedAudit.value.events.find(e => e.action === 'candidate-email-changed' && e.record === 'candidate:' + alice.person.id)
    assert.ok(fact?.at && fact.actor, 'opaque actor and time remain for the email-change fact')
  } finally { await h.close() }
}


export async function checkCandidateLanguage(h, app, address, language) {
  assert.equal((await h.send('/auth/invite', { email: address, displayName: 'Candidate', role: 'member', returnTo: '/candidate' }, h.owner)).status, 202)
  const invitation = await latestMail(h, address)
  const token = new URL(invitation.text.match(/http:\/\/\S+\/auth\/confirm\?token=\S+/)[0]).searchParams.get('token')
  const cookie = (await h.send('/auth/confirm', { token })).cookie
  const receipt = (await h.state()).receipts.find(r => r.application === app.id)
  const path = '/candidate/receipts/' + receipt.id + '/account/email'
  const target = 'new-' + address
  if (language === 'fr') {
    const count = (await h.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').first()).n
    assert.equal((await h.send(path, form({ email: target }), cookie)).status, 409, 'no unreviewed language fallback')
    assert.equal((await h.db.prepare('SELECT count(*) AS n FROM rer_mail_development_outbox').first()).n, count)
    await h.command('candidate-email-copy', { application: app.id, subject: 'Confirmez votre adresse', text: 'Confirmez votre adresse : {link}', reviewed: false }, h.owner, 400)
    await h.command('candidate-email-copy', { application: app.id, subject: 'Confirmez votre adresse', text: 'Confirmez votre adresse : {link}', changedSubject: 'Votre adresse Lodge a changé', changedText: 'Votre adresse a changé. Contactez votre employeur si vous ne l’avez pas demandé.', reviewed: true })
  }
  assert.equal((await h.send(path, form({ email: target }), cookie)).status, 200)
  const verification = await latestMail(h, target)
  assert.match(verification.subject, language === 'es' ? /Confirma tu nuevo correo/ : /Confirmez votre adresse/)
  const link = new URL(verification.text.match(/http:\/\/\S+/)[0])
  assert.equal((await h.send(link.pathname, form({ token: link.searchParams.get('token') }), cookie)).status, 303)
  assert.match((await latestMail(h, address)).subject, language === 'es' ? /Tu correo de Lodge ha cambiado/ : /Votre adresse Lodge a changé/)
  return target
}


export async function bookingFixture() {
  const f = await candidateFixture(), { h, alice, bob, job } = f
  try {
    const current = (await h.state()).vacancies.find(v => v.id === job.id)
    const start = new Date(Date.now() + 7 * 86400000); start.setUTCHours(15, 0, 0, 0)
    const slots = [0, 1, 2].map(day => new Date(start.getTime() + day * 86400000).toISOString())
    const create = async application => {
      const iv = await h.command('interview', { application, planItem: current.plan[0].id, participants: ['owner@example.test'], slots, durationMinutes: 30, location: 'Site office, front entrance', timezone: 'America/New_York' })
      await h.command('availability', { interview: iv.id, slots: [0, 1] })
      await h.command('interview-self-scheduling', { interview: iv.id, enabled: true })
      return iv
    }
    const interview = await create(alice.app.id), otherInterview = await create(bob.app.id)
    return { ...f, slots, interview, otherInterview, path: alice.path + '/interviews/' + interview.id, otherPath: bob.path + '/interviews/' + otherInterview.id }
  } catch (error) { await h.close(); throw error }
}

export async function checkCandidateBooking() {
  const { h, alice, bob, cookie, bobCookie, slots, interview, otherInterview, path, otherPath } = await bookingFixture()
  try {
    const rows = async () => (await h.db.prepare('SELECT kind,id,revision,value FROM l_records ORDER BY kind,id').all()).results
    const before = await rows()
    assert.equal((await h.send(path)).status, 401)
    const shown = await h.send(path, undefined, cookie)
    assert.equal(shown.status, 200); assert.match(shown.text, /Book interview/)
    assert.ok(shown.text.includes(slots[0])); assert.ok(!shown.text.includes(slots[2]), 'a panel-unavailable time is not offered')
    assert.ok(!shown.text.includes('owner@example.test')); assert.ok(!shown.text.includes('Original evidence'))
    for (const other of [otherPath, alice.path + '/interviews/' + otherInterview.id, bob.path + '/interviews/' + interview.id]) {
      const wrong = await h.send(other, undefined, cookie), unknown = await h.send(alice.path + '/interviews/synthetic-lodge-1', undefined, cookie)
      assert.equal(wrong.status, 404); assert.equal(wrong.text, unknown.text)
      assert.equal((await h.send(other, form({ start: slots[0], previousStart: '' }), cookie)).status, 404)
    }
    assert.equal((await h.send(path, form({ start: slots[0], previousStart: '' }), cookie, { origin: 'https://foreign.example.test' })).status, 403)
    assert.deepEqual(await rows(), before, 'refused links and hosts cause no writes')
    assert.equal((await h.send(path, form({ start: slots[2], previousStart: '' }), cookie)).status, 409)
    assert.equal((await h.send(path, form({ start: '2000-01-01T15:00:00.000Z', previousStart: '' }), cookie)).status, 409)
    // Two real candidates compete for one panel time: exactly one transaction can claim it.
    const contenders = await Promise.all([h.send(path, form({ start: slots[0], previousStart: '' }), cookie), h.send(otherPath, form({ start: slots[0], previousStart: '' }), bobCookie)])
    assert.deepEqual(contenders.map(r => r.status).sort(), [303, 409])
    const winner = contenders[0].status === 303 ? { path, cookie, iv: interview } : { path: otherPath, cookie: bobCookie, iv: otherInterview }
    const loser = contenders[0].status === 303 ? { path: otherPath, cookie: bobCookie, iv: otherInterview } : { path, cookie, iv: interview }
    assert.match((await h.send(winner.path, undefined, winner.cookie)).text, /Booked:[\s\S]*Reschedule interview/)
    assert.equal((await h.send(winner.path, form({ start: slots[1], previousStart: '' }), winner.cookie)).status, 409, 'a stale booking form cannot overwrite the appointment')
    assert.equal((await h.send(winner.path, form({ start: slots[1], previousStart: slots[0] }), winner.cookie)).status, 303)
    assert.equal((await h.send(loser.path, form({ start: slots[0], previousStart: '' }), loser.cookie)).status, 303, 'rescheduling releases the old panel slot')
    let state = await h.state()
    assert.equal(state.interviews.filter(iv => [interview.id, otherInterview.id].includes(iv.id) && iv.status === 'scheduled').length, 2)
    assert.deepEqual(state.interviews.find(iv => iv.id === winner.iv.id).candidateBookings.map(b => b.start), [slots[0], slots[1]])
    assert.ok(state.audit.some(event => event.action === 'candidate-interview-rescheduled'))
    await h.command('interview-self-scheduling', { interview: winner.iv.id, enabled: false })
    assert.equal((await h.send(winner.path, form({ start: slots[0], previousStart: slots[1] }), winner.cookie)).status, 409)
    await h.command('cancel-interview', { interview: loser.iv.id, reason: 'Panel change' })
    assert.equal((await h.send(loser.path, form({ start: slots[1], previousStart: slots[0] }), loser.cookie)).status, 409)
    await h.command('interview-self-scheduling', { interview: winner.iv.id, enabled: true })
    await h.send((winner.path === path ? alice : bob).path + '/account/withdraw', form({ confirm: 'yes' }), winner.cookie)
    assert.equal((await h.send(winner.path, form({ start: slots[0], previousStart: slots[1] }), winner.cookie)).status, 409)
    assert.equal((await h.send('/availability/' + interview.candidateToken, form({ slot: '0', start: slots[0], previousStart: '' }))).status, 404, 'withdrawal also closes the possession-only availability link')
    await h.db.prepare('UPDATE oa_sessions SET expires_at=0 WHERE operator_id=(SELECT id FROM oa_operators WHERE email=?)').bind(alice.person.email).run()
    const expiredBefore = await rows()
    assert.equal((await h.send(path, undefined, cookie)).status, 401)
    assert.equal((await h.send(path, form({ start: slots[0], previousStart: slots[1] }), cookie)).status, 401)
    assert.deepEqual(await rows(), expiredBefore)
  } finally { await h.close() }
}

async function shot(page, evidence, name, width) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' fits viewport')
  // Candidate pages use plain text controls; no unlabeled decorative icon system.
  assert.equal(await page.locator('main svg, main [role="img"], main .icon').count(), 0)
  await page.screenshot({ path: join(evidence, `candidate-${name}-${width}.png`), fullPage: true })
}

export async function candidatePage(browser, { root, origin, run, evidence, ownerEmail }) {
  const job = await run('vacancy', { title: 'Residential site coordinator', location: 'Brooklyn, NY', manager: ownerEmail, headcount: 3, description: 'Coordinate safe residential work and clear schedules.', compensation: { currency: 'USD', min: 8000000, max: 10000000, period: 'year' } })
  await run('rubric', { id: job.id, criteria: [{ name: 'Safety', description: 'A practical example of safe site work' }] })
  await run('interview-plan', { id: job.id, plan: [{ name: 'Site walk', stageName: 'Interview' }] })
  const approval = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
  await run('decide-approval', { id: approval.id, decision: 'approved', version: approval.version, reason: 'Budget and plan reviewed' })
  const live = await run('publish', { id: job.id })
  const key = await readDevKey(root)
  for (const width of browserWidths) {
    const employer = await session(browser, root, origin, 'owner', width)
    const visitor = await browser.newContext({ viewport: { width, height: 1000 } })
    let candidate
    try {
      const page = await visitor.newPage()
      const apply = async (name, email) => {
        await page.goto(origin + '/jobs/' + live.slug)
        await page.getByRole('textbox', { name: 'Full name', exact: true }).fill(name)
        await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email)
        await page.getByRole('checkbox', { name: /I have read privacy notice/ }).check()
        await shot(page, evidence, 'application-' + name.split(' ')[0].toLowerCase(), width)
        await page.getByRole('button', { name: 'Submit application', exact: true }).click()
        await page.getByRole('heading', { name: 'Application received', exact: true }).waitFor()
        const receipt = (await page.textContent('main')).match(/LDG-[0-9A-F]{8}/)[0]
        return { receipt, recovery: await page.locator('[data-recovery-code]').textContent() }
      }
      const email = `candidate-${width}@example.test`
      const alice = await apply('Avery Hudson', email)
      await shot(page, evidence, 'submitted', width)
      await page.getByRole('link', { name: 'Recover a receipt', exact: true }).click()
      await shot(page, evidence, 'recovery-form', width)
      await page.getByRole('textbox', { name: 'Private recovery code', exact: true }).fill(alice.recovery)
      await page.getByRole('button', { name: 'Recover receipt', exact: true }).click()
      await page.getByRole('heading', { name: 'Application received', exact: true }).waitFor()
      assert.ok((await page.textContent('main')).includes(alice.receipt))
      assert.equal(await page.getByRole('link', { name: 'Your privacy requests', exact: true }).count(), 0)
      await shot(page, evidence, 'recovered', width)
      const bob = await apply('Blair Okafor', `other-candidate-${width}@example.test`)
      const state = await (await employer.context.request.get(origin + '/api/lodge/state')).json()
      const app = state.applications.find(a => state.receipts.some(r => r.id === alice.receipt && r.application === a.id))
      await employer.page.goto(origin + '/app?application=' + app.id)
      const publish = employer.page.getByRole('link', { name: 'Publish candidate progress and request information', exact: true })
      await publish.waitFor()
      const close = employer.page.getByRole('button', { name: 'Close the application', exact: true })
      const tooltip = employer.page.getByRole('tooltip', { name: 'Close the application', exact: true })
      await close.hover()
      assert.equal(await tooltip.evaluate(el => getComputedStyle(el).transitionDelay), '0.3s, 0.3s', 'hover tooltip uses the 300 ms delay')
      await tooltip.waitFor()
      await employer.page.mouse.move(0, 0)
      await close.focus()
      assert.equal(await tooltip.evaluate(el => getComputedStyle(el).transitionDelay), '0s', 'keyboard focus shows the tooltip immediately')
      await tooltip.waitFor()
      await employer.page.screenshot({ path: join(evidence, `candidate-employer-link-${width}.png`), fullPage: true })
      await publish.click()
      await employer.page.getByLabel('Published progress', { exact: true }).selectOption('In review')
      await employer.page.getByLabel('Request additional information (optional)', { exact: true }).fill('When could you start?')
      await shot(employer.page, evidence, 'employer-update', width)
      await employer.page.getByRole('button', { name: 'Publish candidate update', exact: true }).click()
      await employer.page.getByRole('heading', { name: 'When could you start?', exact: true }).waitFor()
      await shot(employer.page, evidence, 'employer-published', width)
      const currentJob = state.vacancies.find(v => v.id === app.vacancy)
      const future = new Date(Date.now() + 10 * 86400000); future.setUTCHours(15, 0, 0, 0)
      const proposed = await run('interview', { application: app.id, planItem: currentJob.plan[0].id, participants: [ownerEmail], slots: [future.toISOString()], durationMinutes: 30, timezone: 'America/New_York' })
      await run('availability', { interview: proposed.id, slots: [0] })
      await employer.page.goto(origin + '/app?application=' + app.id)
      await employer.page.getByRole('tab', { name: 'Interviews', exact: true }).click()
      await employer.page.getByLabel('Share this interview’s title, location and panel-approved times for candidate booking and rescheduling', { exact: true }).check()
      await employer.page.getByRole('button', { name: 'Save candidate booking', exact: true }).click()
      await employer.page.getByRole('button', { name: 'Close the application', exact: true }).focus()
      await employer.page.getByRole('tooltip', { name: 'Close the application', exact: true }).waitFor()
      await employer.page.screenshot({ path: join(evidence, `candidate-employer-booking-${width}.png`), fullPage: true })

      const signedOut = await page.goto(origin + '/candidate')
      assert.equal(signedOut.status(), 401)
      await page.getByRole('link', { name: /sign in/i }).waitFor()
      await shot(page, evidence, 'signin-required', width)
      const invitation = await employer.context.request.post(origin + '/auth/invite', { headers: { origin }, data: { email, displayName: 'Avery Hudson', role: 'member', returnTo: '/candidate' } })
      assert.equal(invitation.status(), 202, await invitation.text())
      const login = await signInAs({ origin, key, as: email, returnTo: '/candidate' })
      candidate = await browser.newContext({ viewport: { width, height: 1000 } })
      await candidate.addCookies(login.cookies.map(cookie => ({ ...cookie, url: origin })))
      const account = await candidate.newPage()
      await account.goto(origin + '/candidate')
      const receiptLink = account.locator(`a[href="/candidate/receipts/${alice.receipt}"]`)
      await receiptLink.waitFor()
      assert.ok(!(await account.textContent('main')).includes(bob.receipt))
      await shot(account, evidence, 'receipt-list', width)
      await receiptLink.click()
      await account.getByRole('heading', { name: 'Application received', exact: true }).waitFor()
      assert.ok((await account.textContent('main')).includes(alice.receipt))
      await shot(account, evidence, 'own-receipt', width)
      await account.getByRole('link', { name: 'Your privacy requests', exact: true }).click()
      await account.getByRole('heading', { name: 'Your privacy requests', exact: true }).waitFor()
      await account.getByLabel('See a copy of my information', { exact: true }).check()
      await shot(account, evidence, 'access-request', width)
      await account.getByRole('button', { name: 'Send request', exact: true }).click()
      await account.getByRole('heading', { name: 'Your privacy request', exact: true }).waitFor()
      assert.match(await account.textContent('main'), /Verified[\s\S]*Answer due by[\s\S]*Being processed/)
      const statusPath = new URL(account.url()).pathname
      await shot(account, evidence, 'access-status', width)
      const other = await account.goto(origin + '/candidate/receipts/' + bob.receipt)
      assert.equal(other.status(), 404)
      await shot(account, evidence, 'other-receipt-refused', width)
      const otherRequest = await account.goto(origin + '/candidate/receipts/' + bob.receipt + '/requests')
      assert.equal(otherRequest.status(), 404)
      await shot(account, evidence, 'other-requests-refused', width)
      await account.goto(origin + statusPath)
      await account.getByRole('button', { name: 'Sign out', exact: true }).click()
      await account.getByRole('heading', { name: 'Sign in required', exact: true }).waitFor()
      for (const [name, path] of [['ended-receipt', '/candidate/receipts/' + alice.receipt], ['ended-request', statusPath]]) {
        const refusal = await account.goto(origin + path)
        assert.equal(refusal.status(), 401)
        await account.getByRole('link', { name: /sign in/i }).waitFor()
        await shot(account, evidence, name, width)
      }
    } finally { await candidate?.close(); await visitor.close(); await employer.context.close() }
  }
}

// Real server-rendered account pages and real D1; only the outbound mail edge is replaced.
export async function candidateAccountPage(browser, { evidence }) {
  for (const width of browserWidths) {
    const { h, alice, bob, cookie } = await candidateFixture()
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    const employerContext = await browser.newContext({ viewport: { width, height: 1000 } })
    try {
      for (const [signedIn, identity] of [[context, cookie], [employerContext, h.owner]])
        await signedIn.addCookies(identity.split('; ').map(part => ({ name: part.split('=')[0], value: part.slice(part.indexOf('=') + 1), url: h.origin })))
      const page = await context.newPage(), path = alice.path + '/account'
      const employer = await employerContext.newPage()
      await h.command('candidate-progress', { application: alice.app.id, progress: 'Interviewing', message: 'We would like to meet you.', request: 'When could you start?' })
      const original = await attachResume(h, alice.app, originalScan)
      await employer.goto(h.origin + '/candidate/employer/' + alice.app.id)
      await employer.getByLabel('Original resume', { exact: true }).selectOption(original.id)
      await employer.getByRole('button', { name: 'Request replacement resume', exact: true }).click()
      await employer.getByRole('heading', { name: 'Awaiting replacement resume', exact: true }).waitFor()
      await page.goto(h.origin + path)
      await page.getByRole('status').getByText('Interviewing', { exact: true }).waitFor()
      const [pdf] = resumeFiles(alice.person.name, alice.person.email, 'replacement')
      await page.getByLabel('Resume PDF (up to 1 MB)', { exact: true }).setInputFiles({ name: pdf.name, mimeType: pdf.mediaType, buffer: pdf.bytes })
      await shot(page, evidence, 'account-replacement-resume', width)
      await page.getByRole('button', { name: 'Send replacement resume', exact: true }).click()
      await page.getByRole('status').getByText(/^Replacement resume received/).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Send replacement resume', exact: true }).count(), 0)
      await employer.reload()
      await employer.getByRole('heading', { name: 'Replacement resume received', exact: true }).waitFor()
      for (const [label, file] of [['Download original resume', originalScan], ['Download replacement resume', pdf]]) {
        const [download] = await Promise.all([
          employer.waitForEvent('download'),
          employer.getByRole('link', { name: label + ' · ' + file.name, exact: true }).click(),
        ])
        assert.deepEqual(await readFile(await download.path()), file.bytes)
      }
      await shot(employer, evidence, 'employer-replacement-resume-received', width)
      await page.getByLabel('Your answer', { exact: true }).fill('Two weeks after notice.')
      await shot(page, evidence, 'account-answer', width)
      await page.getByRole('button', { name: 'Send answer', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.getByText('Your answer: Two weeks after notice.', { exact: true }).waitFor()
      await page.getByLabel('Preferred contact', { exact: true }).selectOption('email')
      await page.getByLabel('You may contact me about other suitable roles.', { exact: true }).check()
      await page.getByRole('button', { name: 'Save contact preferences', exact: true }).click()
      await page.reload()
      assert.equal(await page.getByLabel('Preferred contact', { exact: true }).inputValue(), 'email')
      assert.equal(await page.getByLabel('You may contact me about other suitable roles.', { exact: true }).isChecked(), true)
      await page.getByLabel('Preferred contact', { exact: true }).selectOption('none')
      await page.getByLabel('You may contact me about other suitable roles.', { exact: true }).uncheck()
      await page.getByRole('button', { name: 'Save contact preferences', exact: true }).click()
      await shot(page, evidence, 'account-preferences', width)
      await page.reload()
      assert.equal(await page.getByLabel('Preferred contact', { exact: true }).inputValue(), 'none')
      assert.equal(await page.getByLabel('You may contact me about other suitable roles.', { exact: true }).isChecked(), false)
      const newEmail = 'account-browser-new@example.test'
      await page.getByLabel('New email', { exact: true }).fill(newEmail)
      await page.getByRole('button', { name: 'Verify new email', exact: true }).click()
      await page.getByRole('heading', { name: 'Check your new email', exact: true }).waitFor()
      await shot(page, evidence, 'email-sent', width)
      const mail = await latestMail(h, newEmail)
      await page.goto(mail.text.match(/http:\/\/\S+/)[0])
      await page.getByRole('heading', { name: 'Confirm your new email', exact: true }).waitFor()
      await shot(page, evidence, 'email-confirm', width)
      await page.getByRole('button', { name: 'Confirm email change', exact: true }).click()
      await page.getByText(newEmail, { exact: true }).waitFor()
      assert.match((await latestMail(h, alice.person.email)).subject, /Your Lodge email was changed/)
      await shot(page, evidence, 'email-verified', width)
      assert.equal((await page.goto(h.origin + bob.path + '/account')).status(), 404)
      await shot(page, evidence, 'account-other-refused', width)
      await page.goto(h.origin + path)
      await page.getByLabel('I want to withdraw this application.', { exact: true }).check()
      await shot(page, evidence, 'withdraw-confirm', width)
      await page.getByRole('button', { name: 'Withdraw application', exact: true }).click()
      await page.getByRole('status').getByText('Withdrawn', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Send answer', exact: true }).count(), 0)
      await shot(page, evidence, 'withdrawn', width)
    } finally { await employerContext.close(); await context.close(); await h.close() }
  }
}

export async function candidateBookingPage(browser, { evidence }) {
  for (const width of browserWidths) {
    const { h, cookie, bob, interview, path, slots } = await bookingFixture()
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    try {
      await context.addCookies(cookie.split('; ').map(part => ({ name: part.split('=')[0], value: part.slice(part.indexOf('=') + 1), url: h.origin })))
      const page = await context.newPage()
      await page.goto(h.origin + path)
      await page.getByRole('heading', { name: 'Your interview', exact: true }).waitFor()
      await page.getByLabel('Interview time', { exact: true }).selectOption(slots[0])
      await shot(page, evidence, 'booking-choose', width)
      await page.getByRole('button', { name: 'Book interview', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('status').getByText(/Booked:/).waitFor()
      await shot(page, evidence, 'booking-confirmed', width)
      await page.getByLabel('Interview time', { exact: true }).selectOption(slots[1])
      await shot(page, evidence, 'reschedule-choose', width)
      await page.getByRole('button', { name: 'Reschedule interview', exact: true }).click()
      assert.equal((await h.state()).interviews.find(iv => iv.id === interview.id).start, slots[1])
      assert.equal(await page.getByLabel('Interview time', { exact: true }).inputValue(), slots[1], 'the selected time stays aligned with the confirmed booking')
      await shot(page, evidence, 'rescheduled', width)
      assert.equal((await page.goto(h.origin + bob.path + '/interviews/' + interview.id)).status(), 404)
      await shot(page, evidence, 'booking-other-refused', width)
      await h.command('cancel-interview', { interview: interview.id, reason: 'Employer canceled' })
      await page.goto(h.origin + path)
      await page.getByRole('status').getByText('Canceled', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Reschedule interview', exact: true }).count(), 0)
      await shot(page, evidence, 'booking-canceled', width)
    } finally { await context.close(); await h.close() }
  }
}
