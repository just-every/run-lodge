import { runtimeBindings, type Bindings } from '../../auth.server'
import type { State } from '../core/state'
import { actorFor, load, save } from '../core/store'
import { Fault, now } from '../core/types'
import { authorizingSession } from './credentials'
import { DELIVERY, mayShareStage, signingSecret, subscription, webhookEndpoint, webhookHmac, type Attempt, type Delivery } from './stage-webhooks'

function updateAttempt(state: State, delivery: Delivery, attempt: Attempt) {
  state.put(DELIVERY, delivery.id, { ...delivery, status: attempt.status, attempts: [...delivery.attempts.slice(0, -1), attempt] })
  state.audit(null, 'stage-webhook-' + attempt.status, 'application:' + delivery.application, {
    subscription: delivery.subscription, eventId: delivery.event, attemptId: attempt.id, httpStatus: attempt.httpStatus,
  })
}

async function authorFor(state: State, env: Bindings, sessionId: string, authorId: string) {
  const session = await authorizingSession(env.DB, sessionId, authorId)
  if (!session || (session.kind === 'dev' && (env.AUTH_LOCAL !== 'true' || !env.RER_DEV_KEY || env.RER_DEV_IDENTITY === 'off'))) return
  try { return actorFor(session, state) } catch (error) {
    if (!(error instanceof Fault)) throw error
  }
}

async function deliver(env: Bindings, id: string) {
  const state = await load(env.DB), delivery = state.find(DELIVERY, id) as Delivery | undefined
  if (!delivery || delivery.status !== 'queued') return
  const attempt = delivery.attempts.at(-1)!
  const webhook = subscription(state, delivery.subscription)
  const actor = webhook && !webhook.revokedAt && await authorFor(state, env, webhook.authorSession, webhook.authorId)
  const eligible = webhook && actor && actor.email === webhook.author && webhook.jobs.includes(delivery.job) &&
    mayShareStage(state, actor, delivery.application, delivery.job)
  const secret = eligible ? await signingSecret(env, webhook) : undefined
  if (!eligible || !secret) {
    updateAttempt(state, delivery, { ...attempt, status: 'withheld', finishedAt: now(), message: eligible ? 'Signing key is unavailable' : 'The endpoint approval or job access is no longer active' })
    await save(env.DB, state, null)
    return
  }

  const body = JSON.stringify({ id: delivery.event, type: 'application.stage_changed', version: 1, occurredAt: delivery.occurredAt,
    application: delivery.application, job: delivery.job, from: delivery.from, to: delivery.to })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = await webhookHmac(secret, timestamp + '.' + body)
  const started = { ...attempt, status: 'sending' as const, startedAt: now() }
  updateAttempt(state, delivery, started)
  // Fences the approving actor, records and this delivery. Only the winning claim may POST.
  await save(env.DB, state, actor)

  let outcome: Pick<Attempt, 'status' | 'message' | 'httpStatus'>
  try {
    const response = await fetch(webhookEndpoint(webhook.endpoint, runtimeBindings(env).AUTH_ORIGIN), {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000), body,
      headers: { 'content-type': 'application/json', 'x-lodge-event-id': delivery.event,
        'x-lodge-timestamp': timestamp, 'x-lodge-signature': 'sha256=' + signature },
    })
    outcome = { status: response.ok ? 'accepted' : 'failed', httpStatus: response.status }
    await response.body?.cancel().catch(() => {})
  } catch {
    outcome = { status: 'uncertain', message: 'The receiver did not return a confirmed response' }
  }
  const after = await load(env.DB), current = after.find(DELIVERY, id) as Delivery | undefined
  if (!current || current.status !== 'sending' || current.attempts.at(-1)?.id !== attempt.id) return
  updateAttempt(after, current, { ...started, ...outcome, finishedAt: now() })
  await save(env.DB, after, null)
}

/** New attempts are dispatched after commit. An interrupted POST stays visible for explicit replay. */
export async function flushStageWebhooks(env: Bindings) {
  if (env.RER_DEMO === '1') return
  try {
    const { results } = await env.DB.prepare("SELECT id FROM l_records WHERE kind=? AND json_extract(value,'$.status')='queued' ORDER BY json_extract(value,'$.attempts[#-1].queuedAt'),id LIMIT 24")
      .bind(DELIVERY).all<{ id: string }>()
    for (let i = 0; i < results.length; i += 6) {
      const batch = await Promise.allSettled(results.slice(i, i + 6).map(row => deliver(env, row.id)))
      for (const result of batch) {
        if (result.status === 'rejected' && !(result.reason instanceof Fault && result.reason.status === 409))
          console.error('stage webhook dispatch failed', (result.reason as Error)?.name)
      }
    }
  } catch (error) { console.error('stage webhook dispatch failed', (error as Error)?.name) }
}
