import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { notificationAdmin, pushConfigured, pushFailure, sendPush } from './notifications-server'
import { errorAlertPayload, type ErrorAlertJob } from './error-alerts'

export function errorAlertsEnabled() { return process.env.ERROR_ALERTS_ENABLED === 'true' }

export function errorAlertCronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET
  return !!secret && timingSafeEqual(createHash('sha256').update(request.headers.get('authorization') || '').digest(), createHash('sha256').update(`Bearer ${secret}`).digest())
}

// Never call actionFailure/logServerFailure here: alert failures must not alert themselves.
function diagnostic(stage: string) { console.error(JSON.stringify({ event: 'error_alert_failed', stage })) }

export async function runErrorAlerts() {
  let processed = 0, failed = false
  if (!errorAlertsEnabled()) return { processed, failed, enabled: false }
  if (!pushConfigured()) { diagnostic('configuration'); return { processed, failed: true, enabled: true } }
  let db: ReturnType<typeof notificationAdmin> | undefined
  try {
    db = notificationAdmin()
    const { error } = await db.rpc('enqueue_error_alerts')
    if (error) throw new Error('enqueue')
    const started = Date.now()
    while (processed < 50 && Date.now() - started < 35000) {
      const { data, error: claimError } = await db.rpc('claim_error_alert')
      if (claimError) throw new Error('claim')
      if (!data) break
      const job = data as ErrorAlertJob
      let outcome = { result: 'accepted', code: '' }
      try {
        await sendPush({ endpoint: job.endpoint, keys: job.keys }, errorAlertPayload(job),
          (Date.parse(job.expires_at) - Date.now()) / 1000, createHash('sha256').update(job.round).digest('base64url').slice(0, 32))
      } catch (error) { outcome = pushFailure(error); failed = true }
      const { error: finishError } = await db.rpc('finish_error_alert', { p_id: job.id, p_token: job.token, p_result: outcome.result, p_code: outcome.code || null })
      if (finishError) throw new Error('finish')
      processed++
    }
  } catch { diagnostic('processing'); failed = true }
  if (db) {
    try {
      const { error } = await db.rpc('finish_error_alert_worker', { p_failed: failed })
      if (error) { diagnostic('status'); failed = true }
    } catch { diagnostic('status'); failed = true }
  }
  return { processed, failed, enabled: true }
}
