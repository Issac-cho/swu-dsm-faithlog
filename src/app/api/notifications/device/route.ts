import { createClient } from '@/utils/supabase/server'
import { deviceKey, notificationAdmin, pushConfigured, sendPush, pushFailure } from '@/lib/notifications-server'
import { validPushSubscription, validNotificationMessage } from '@/lib/notifications'
import { actionFailure, isSignedOutError } from '@/lib/action-errors'

export const runtime = 'nodejs'

export async function GET() {
  try {
  const client = await createClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError && !isSignedOutError(authError)) return Response.json(actionFailure('device.auth', authError), { status: 503 })
  if (!user) return Response.json({ error: '로그인이 필요합니다.' }, { status: 401 })
  if (!pushConfigured()) return Response.json({ configured: false, registered: false })
  const key = await deviceKey()
  if (!key) return Response.json({ configured: true, registered: false })
  const { data, error } = await notificationAdmin().from('push_devices').select('active').eq('device_key', key).eq('user_id', user.id).maybeSingle()
  if (error) return Response.json(actionFailure('device.read', error), { status: 503 })
  return Response.json({ configured: true, registered: !!data?.active })
  } catch (error) { return Response.json(actionFailure('device.read', error), { status: 503 }) }
}

export async function POST(request: Request) {
  try {
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 })
  const client = await createClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError && !isSignedOutError(authError)) return Response.json(actionFailure('device.auth', authError), { status: 503 })
  if (!user) return Response.json({ error: '로그인이 필요합니다.' }, { status: 401 })
  if (!pushConfigured()) return Response.json(actionFailure('device.configuration', { code: 'INVALID_CONFIGURATION' }), { status: 503 })
  const raw = await request.text()
  if (raw.length > 5000) return new Response(null, { status: 413 })
  let body
  try { body = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
  const db = notificationAdmin()
  const key = await deviceKey(body?.action === 'register')
  if (!key) return Response.json({ error: '먼저 현재 기기의 알림을 등록해주세요.' }, { status: 400 })
  if (body?.action === 'register') {
    if (!validPushSubscription(body.subscription)) return Response.json({ error: '지원하는 브라우저의 유효한 구독이 필요합니다.' }, { status: 400 })
    // A new cookie cannot overwrite another browser's subscription or move it to a different account.
    const { error } = await db.from('push_devices').upsert({ device_key: key, user_id: user.id,
      endpoint: body.subscription.endpoint, keys: body.subscription.keys, active: true, updated_at: new Date().toISOString() }, { onConflict: 'device_key' })
    if (error) return Response.json(actionFailure('device.register', error), { status: error.code === '23505' ? 409 : 503 })
    return Response.json({ success: true })
  }
  if (body?.action === 'remove') {
    const { error } = await db.from('push_devices').delete().eq('device_key', key).eq('user_id', user.id)
    return Response.json(error ? actionFailure('device.remove', error) : { success: true }, { status: error ? 503 : 200 })
  }
  if (body?.action === 'test') {
    if (body.message !== undefined && !validNotificationMessage(body.message)) return Response.json({ error: '테스트 문구를 확인해주세요.' }, { status: 400 })
    const { data, error } = await db.from('push_devices').update({ test_after: new Date(Date.now() + 60000).toISOString() })
      .eq('device_key', key).eq('user_id', user.id).eq('active', true).lte('test_after', new Date().toISOString()).select('id,endpoint,keys').maybeSingle()
    if (error) return Response.json(actionFailure('device.test.reserve', error), { status: 503 })
    if (!data) return Response.json({ error: '등록 상태를 확인하거나 1분 후 다시 시도해주세요.' }, { status: 429 })
    try {
      await sendPush(data, { title: body.message?.title || '알림 테스트 🔔', body: body.message?.body || '이 알림이 보이면 준비가 되었어요!', url: '/app/settings', tag: 'faithlog-test' }, 60)
      return Response.json({ success: true })
    } catch (e) {
      if (pushFailure(e).result === 'gone') {
        const { error } = await db.from('push_devices').update({ active: false }).eq('id', data.id)
        if (error) actionFailure('device.deactivate', error)
      }
      return Response.json(actionFailure('device.test.send', e), { status: 503 })
    }
  }
  return new Response(null, { status: 400 })
  } catch (error) { return Response.json(actionFailure('device.request', error), { status: 503 }) }
}
