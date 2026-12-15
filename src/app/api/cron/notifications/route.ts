import { maintenanceJobResponse } from '@/lib/maintenance-job'
import { observeJob } from '@/lib/job-diagnostics'
import { timingSafeEqual, createHash } from 'node:crypto'
import { notificationAdmin, pushConfigured, pushFailure, sendPush } from '@/lib/notifications-server'
import { notificationPath } from '@/lib/notifications'
import { errorAlertCronAuthorized, runErrorAlerts } from '@/lib/error-alerts-server'
import { actionFailure } from '@/lib/action-errors'

export const runtime = 'nodejs'
export const maxDuration = 60

async function scheduledNotifications(request: Request) {
  try {
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get('authorization') || ''
  if (!secret || !timingSafeEqual(createHash('sha256').update(auth).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) {
    return new Response(null, { status: 401 })
  }
  if (!pushConfigured()) return Response.json(actionFailure('cron.configuration', { code: 'INVALID_CONFIGURATION' }), { status: 503 })
  const db = notificationAdmin()
  const { error } = await observeJob('cron.enqueue_prayer_notifications', () => db.rpc('enqueue_prayer_notifications'))
  if (error) return Response.json(actionFailure('cron.enqueue_prayer_notifications', error), { status: 503 })
  const { error: itemError } = await observeJob('cron.enqueue_notification_items', () => db.rpc('enqueue_notification_items'))
  if (itemError) return Response.json(actionFailure('cron.enqueue_notification_items', itemError), { status: 503 })
  const { error: checklistError } = await observeJob('cron.enqueue_checklist_alarms', () => db.rpc('enqueue_checklist_alarms'))
  if (checklistError) return Response.json(actionFailure('cron.enqueue_checklist_alarms', checklistError), { status: 503 })
  const started = Date.now()
  let processed = 0
  let failed = false
  const { error: digestError } = await observeJob('cron.enqueue_operator_digest', () => db.rpc('enqueue_operator_digest'))
  if (digestError) { actionFailure('cron.enqueue_operator_digest', digestError); failed = true }
  // Each lane claims one item immediately before sending; SQL locks coordinate overlapping cron requests.
  await Promise.all(['community_prayer', 'community_announcement', 'operator_announcement', 'checklist_reminder', 'cell_competition', 'operator_digest'].map(async kind => {
    const digest = kind === 'operator_digest'
    if (digest && digestError) return
    while (Date.now() - started < 40000) {
      const { data: item, error } = digest ? await db.rpc('claim_operator_digest') : await db.rpc('claim_notification_type', { p_kind: kind })
      if (error) { actionFailure('cron.claim_notification_type', error); failed = true; break }
      if (!item) break
      if (!digest) {
        const allowed = await db.rpc('closure_delivery_allowed', { p_delivery: item.id })
        // Backward-compatible staged installation only while the feature is off.
        const absent = allowed.error && ['PGRST202','42883'].includes(allowed.error.code) && process.env.COMMUNITY_CLOSURE_ENABLED !== 'true'
        if (!absent && (allowed.error || !allowed.data)) {
          if (allowed.error) { actionFailure('cron.closure.delivery', allowed.error); failed = true; break }
          const skipped = await db.rpc('skip_closed_notification', { p_delivery: item.id, p_token: item.token })
          if (skipped.error) { failed = true; break }
          continue
        }
      }
      let outcome = { result: 'accepted', code: '' }
      try {
        await sendPush({ endpoint: item.endpoint, keys: item.keys }, {
          title: digest ? '운영자 문의 알림' : item.item ? `${item.label} · ${item.title}` : item.title,
          body: digest ? `안 읽은 문의가 ${item.unread}건 있습니다.` : item.body,
          url: digest ? '/app/operator/contact?tab=inquiries' : item.event ? `/app/notifications/open?event=${item.event}` : item.item ? `/app/notifications/open?item=${item.item}` : notificationPath(item.campaign),
          tag: digest ? 'operator-inquiry-digest' : `notification-${item.round}`, expiresAt: item.expires_at,
        }, (Date.parse(item.expires_at) - Date.now()) / 1000, createHash('sha256').update(digest ? item.id : item.round).digest('base64url').slice(0, 32))
      } catch (e) { actionFailure('cron.send_push', e); outcome = pushFailure(e) }
      const { error: finishError } = await db.rpc(digest ? 'finish_operator_digest' : 'finish_notification_delivery', {
        p_id: item.id, p_token: item.token, p_result: outcome.result, p_code: outcome.code || null,
      })
      if (finishError) { actionFailure('cron.finish_notification_delivery', finishError); failed = true; break }
      processed++
    }
  }))
  return Response.json({ processed, failed }, { status: failed ? 503 : 200 })
  } catch (error) { return Response.json(actionFailure('cron.notifications', error), { status: 503 }) }
}


// Start the error lane independently: ordinary enqueue failures must not suppress alerts.
export async function GET(request: Request) {
  const maintenance = await maintenanceJobResponse(request)
  if (maintenance) return maintenance
  if (!errorAlertCronAuthorized(request)) return new Response(null, { status: 401 })
  const [normal, alerts] = await Promise.all([scheduledNotifications(request), runErrorAlerts()])
  const result = await normal.json()
  return Response.json({ ...result, errorAlerts: alerts }, { status: normal.ok && !alerts.failed ? 200 : 503 })
}
