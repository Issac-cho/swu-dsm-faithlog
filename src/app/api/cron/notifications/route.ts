import { timingSafeEqual, createHash } from 'node:crypto'
import { notificationAdmin, pushConfigured, pushFailure, sendPush } from '@/lib/notifications-server'
import { notificationPath } from '@/lib/notifications'
import { actionFailure } from '@/lib/action-errors'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  try {
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get('authorization') || ''
  if (!secret || !timingSafeEqual(createHash('sha256').update(auth).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) {
    return new Response(null, { status: 401 })
  }
  if (!pushConfigured()) return Response.json(actionFailure('cron.configuration', { code: 'INVALID_CONFIGURATION' }), { status: 503 })
  const db = notificationAdmin()
  const { error } = await db.rpc('enqueue_prayer_notifications')
  if (error) return Response.json(actionFailure('cron.enqueue_prayer_notifications', error), { status: 503 })
  const { error: itemError } = await db.rpc('enqueue_notification_items')
  if (itemError) return Response.json(actionFailure('cron.enqueue_notification_items', itemError), { status: 503 })
  const { error: checklistError } = await db.rpc('enqueue_checklist_alarms')
  if (checklistError) return Response.json(actionFailure('cron.enqueue_checklist_alarms', checklistError), { status: 503 })
  const started = Date.now()
  let processed = 0
  let failed = false
  // Each lane claims one item immediately before sending; SQL locks coordinate overlapping cron requests.
  await Promise.all(['community_prayer', 'community_announcement', 'operator_announcement', 'checklist_reminder', 'cell_competition'].map(async kind => {
    while (Date.now() - started < 40000) {
      const { data: item, error } = await db.rpc('claim_notification_type', { p_kind: kind })
      if (error) { actionFailure('cron.claim_notification_type', error); failed = true; break }
      if (!item) break
      let outcome = { result: 'accepted', code: '' }
      try {
        await sendPush({ endpoint: item.endpoint, keys: item.keys }, {
          title: item.item ? `${item.label} · ${item.title}` : item.title, body: item.body,
          url: item.event ? `/app/notifications/open?event=${item.event}` : item.item ? `/app/notifications/open?item=${item.item}` : notificationPath(item.campaign),
          tag: `notification-${item.round}`, expiresAt: item.expires_at,
        }, (Date.parse(item.expires_at) - Date.now()) / 1000, createHash('sha256').update(item.round).digest('base64url').slice(0, 32))
      } catch (e) { actionFailure('cron.send_push', e); outcome = pushFailure(e) }
      const { error: finishError } = await db.rpc('finish_notification_delivery', {
        p_id: item.id, p_token: item.token, p_result: outcome.result, p_code: outcome.code || null,
      })
      if (finishError) { actionFailure('cron.finish_notification_delivery', finishError); failed = true; break }
      processed++
    }
  }))
  return Response.json({ processed, failed }, { status: failed ? 503 : 200 })
  } catch (error) { return Response.json(actionFailure('cron.notifications', error), { status: 503 }) }
}
