import type { Bindings } from '../../auth.server'
import { can, canSeeApplication, cleared, isAdmin, managesVacancy } from '../core/access'
import type { State } from '../core/state'
import { currentHuman } from '../core/store'
import { Fault, list, now, requireThat, sha256, text, uid, type Actor } from '../core/types'
import { newStageChanges } from '../records/pipeline'
import { requireJobs } from './credentials'

export const SUBSCRIPTION = 'stage-webhook'
export const DELIVERY = 'stage-webhook-delivery'

interface Subscription {
  id: string
  name: string
  endpoint: string
  jobs: string[]
  author: string
  authorId: string
  authorSession: string
  keyDigest: string
  createdAt: string
  revokedAt: string | null
}

export interface Attempt {
  id: string
  status: 'queued' | 'sending' | 'accepted' | 'failed' | 'uncertain' | 'withheld'
  queuedAt: string
  startedAt?: string
  finishedAt?: string
  httpStatus?: number
  message?: string
}

export interface Delivery {
  id: string
  subscription: string
  application: string
  job: string
  event: string
  occurredAt: string
  from: string
  to: string
  status: Attempt['status']
  attempts: Attempt[]
}

const utf8 = new TextEncoder()
export async function webhookHmac(key: string, value: string) {
  const material = await crypto.subtle.importKey('raw', utf8.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', material, utf8.encode(value))), b => b.toString(16).padStart(2, '0')).join('')
}
const deriveKey = (root: string, id: string) => webhookHmac(root, 'lodge-stage-webhook:v1\0' + id)
const validRoot = (root: string | undefined): root is string => typeof root === 'string' && /^[a-f0-9]{64}$/.test(root)

export async function signingSecret(env: Bindings, webhook: Subscription) {
  for (const root of [env.INSTALLATION_KEY, env.INSTALLATION_KEY_PREVIOUS]) {
    if (!validRoot(root)) continue
    const key = await deriveKey(root, webhook.id)
    if (await sha256(key) === webhook.keyDigest) return key
  }
}

export function webhookEndpoint(value: unknown, origin: string) {
  const raw = text(value, 'Webhook endpoint', 2000)
  const message = 'Enter a public HTTPS endpoint without credentials or a fragment'
  let url: URL
  try { url = new URL(raw) } catch { throw new Fault(400, message) }
  const hostname = url.hostname
  requireThat(/^https:\/\//i.test(raw) && !/[\\\r\n\t#]/.test(raw) && !url.username && !url.password && !url.port &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname) &&
    !/\.(localhost|local|lan|internal|home|invalid|test)$/.test(hostname) &&
    hostname !== new URL(origin).hostname, message)
  return url.href
}

function requireManager(actor: Actor) {
  requireThat(!actor.agent && isAdmin(actor), 'Only a human owner or hiring admin manages stage webhooks', 403)
}

export async function subscribeStageWebhook(state: State, actor: Actor, env: Bindings, input: Record<string, unknown>) {
  requireManager(actor)
  const name = text(input.name, 'Webhook name', 100)
  const endpoint = webhookEndpoint(input.endpoint, env.AUTH_ORIGIN)
  const jobs = [...new Set(list(input.jobs, 'Jobs', 100, job => text(job, 'Job', 200)))]
  requireThat(jobs.length, 'Choose at least one job')
  requireJobs(state, actor, jobs)
  requireThat(jobs.every(id => !state.get('vacancy', id).imported), 'Choose live Lodge jobs')
  requireThat(input.approved === true, 'Approve the endpoint for the selected jobs')
  requireThat(validRoot(env.INSTALLATION_KEY), 'Webhook signing requires an installation key', 503)
  const id = uid(), secret = await deriveKey(env.INSTALLATION_KEY, id)
  const webhook: Subscription = { id, name, endpoint, jobs, author: actor.email, authorId: actor.id, authorSession: actor.session,
    keyDigest: await sha256(secret), createdAt: now(), revokedAt: null }
  state.put(SUBSCRIPTION, id, { ...webhook })
  state.audit(actor, 'stage-webhook-approved', 'stage-webhook:' + id, { jobCount: jobs.length })
  return { webhook: webhookMetadata(webhook), secret }
}

function webhookMetadata(webhook: Subscription) {
  const { id, name, endpoint, jobs, createdAt, revokedAt } = webhook
  return { id, name, host: endpoint ? new URL(endpoint).hostname : null, jobs, createdAt, revokedAt }
}

export function subscription(state: State, id: string) {
  return state.find(SUBSCRIPTION, id) as Subscription | undefined
}

function ownWebhook(state: State, actor: Actor, id: string) {
  requireManager(actor)
  const webhook = subscription(state, id)
  requireThat(webhook?.authorId === actor.id, 'Webhook not found', 404)
  return webhook
}

export function revokeStageWebhook(state: State, actor: Actor, id: string) {
  const webhook = ownWebhook(state, actor, id)
  if (webhook.revokedAt) return webhookMetadata(webhook)
  const revoked = { ...webhook, endpoint: '', keyDigest: '', authorSession: '', revokedAt: now() }
  state.put(SUBSCRIPTION, id, revoked)
  state.audit(actor, 'stage-webhook-revoked', 'stage-webhook:' + id)
  return webhookMetadata(revoked)
}

export function revokeMemberWebhooks(state: State, actor: Actor, email: string) {
  for (const webhook of state.scan(SUBSCRIPTION) as Subscription[]) {
    if (webhook.author !== email || webhook.revokedAt) continue
    state.put(SUBSCRIPTION, webhook.id, { ...webhook, endpoint: '', keyDigest: '', authorSession: '', revokedAt: now() })
    state.audit(actor, 'stage-webhook-revoked', 'stage-webhook:' + webhook.id)
  }
}

export function mayShareStage(state: State, actor: Actor, application: string, jobId: string) {
  if (actor.agent || !isAdmin(actor)) return false
  const app = state.find('application', application), job = state.find('vacancy', jobId)
  if (!app || !job || app.vacancy !== jobId || app.imported || job.imported) return false
  const person = state.find('candidate', app.candidate)
  return !!person && !person.deleted && !person.mergedInto && cleared(actor, job, 'confidential') &&
    managesVacancy(actor, job) && can(state, actor, job, 'settings') && canSeeApplication(state, actor, app)
}

const queuedAttempt = (): Attempt => ({ id: uid(), status: 'queued', queuedAt: now() })

/** Freeze the minimal event in the same transaction as the application move. */
export function queueStageWebhooks(state: State) {
  const events = newStageChanges(state)
  if (!events.length) return
  const webhooks = (state.scan(SUBSCRIPTION) as Subscription[]).filter(webhook => !webhook.revokedAt)
  for (const event of events) {
    const app = state.find('application', event.application)
    if (!app) continue
    for (const webhook of webhooks) {
      if (!webhook.jobs.includes(app.vacancy)) continue
      const author = currentHuman(state, webhook.author)
      if (!author || !mayShareStage(state, author, app.id, app.vacancy)) continue
      const id = webhook.id + ':' + event.id
      const delivery: Delivery = { id, subscription: webhook.id, application: app.id, job: app.vacancy,
        event: event.id, occurredAt: event.at, from: event.from, to: event.to, status: 'queued', attempts: [queuedAttempt()] }
      state.put(DELIVERY, id, { ...delivery })
    }
  }
}

export const STALLED_AFTER_MS = 30_000
export function latestAttempt(delivery: Delivery): Attempt {
  const attempt = delivery.attempts.at(-1)!
  if (attempt.status === 'sending' && Date.parse(attempt.startedAt!) <= Date.now() - STALLED_AFTER_MS)
    return { ...attempt, status: 'uncertain', message: 'Delivery outcome was not recorded' }
  return attempt
}

export function stageWebhookView(state: State, actor: Actor) {
  requireManager(actor)
  const webhooks = (state.all(SUBSCRIPTION) as Subscription[]).filter(webhook => webhook.authorId === actor.id)
  const owned = new Set(webhooks.map(webhook => webhook.id))
  const deliveries = (state.all(DELIVERY) as Delivery[]).filter(delivery => owned.has(delivery.subscription) &&
    mayShareStage(state, actor, delivery.application, delivery.job))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id))
    .map(delivery => { const attempt = latestAttempt(delivery); return { ...delivery, status: attempt.status, attempts: [...delivery.attempts.slice(0, -1), attempt] } })
  return webhooks.map(webhook => ({ ...webhookMetadata(webhook), deliveries: deliveries.filter(delivery => delivery.subscription === webhook.id) }))
}

export function replayStageWebhook(state: State, actor: Actor, id: string, eventId: string) {
  const webhook = ownWebhook(state, actor, id)
  const delivery = state.find(DELIVERY, id + ':' + eventId) as Delivery | undefined
  requireThat(delivery && webhook.jobs.includes(delivery.job) && mayShareStage(state, actor, delivery.application, delivery.job), 'Webhook event not found', 404)
  requireThat(!webhook.revokedAt, 'This webhook is revoked', 409)
  const last = latestAttempt(delivery)
  requireThat(last.status !== 'queued' && last.status !== 'sending', 'A delivery attempt is already in progress', 409)
  const attempt = queuedAttempt()
  state.put(DELIVERY, delivery.id, { ...delivery, status: attempt.status, attempts: [...delivery.attempts.slice(0, -1), last, attempt] })
  state.audit(actor, 'stage-webhook-replay-queued', 'application:' + delivery.application, { subscription: id, eventId, attemptId: attempt.id })
  return { eventId, attemptId: attempt.id }
}
