import { timingSafeEqual, createHash } from 'node:crypto'
import { notificationAdmin, pushConfigured, pushFailure, sendPush } from '@/lib/notifications-server'
import { notificationPath } from '@/lib/notifications'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get('authorization') || ''
  if (!secret || !timingSafeEqual(createHash('sha256').update(auth).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) {
    return new Response(null, { status: 401 })
  }
  if (!pushConfigured()) return Response.json({ error: '알림 서버 설정이 필요합니다.' }, { status: 503 })
  const db = notificationAdmin()
  const { error } = await db.rpc('enqueue_prayer_notifications')
  if (error) return Response.json({ error: '알림 예약 작업 실패' }, { status: 503 })
  const started = Date.now()
  let processed = 0
  let failed = false
  // Each lane claims one item immediately before sending; SQL locks coordinate overlapping cron requests.
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (Date.now() - started < 40000) {
      const { data: item, error } = await db.rpc('claim_notification_delivery')
      if (error) { failed = true; break }
      if (!item) break
      let outcome = { result: 'accepted', code: '' }
      try {
        await sendPush({ endpoint: item.endpoint, keys: item.keys }, {
          title: item.title, body: item.body, url: notificationPath(item.campaign),
          tag: `prayer-${item.round}`, expiresAt: item.expires_at,
        }, (Date.parse(item.expires_at) - Date.now()) / 1000, createHash('sha256').update(item.round).digest('base64url').slice(0, 32))
      } catch (e) { outcome = pushFailure(e) }
      const { error: finishError } = await db.rpc('finish_notification_delivery', {
        p_id: item.id, p_token: item.token, p_result: outcome.result, p_code: outcome.code || null,
      })
      if (finishError) { failed = true; break }
      processed++
    }
  }))
  return Response.json({ processed, failed }, { status: failed ? 503 : 200 })
}
