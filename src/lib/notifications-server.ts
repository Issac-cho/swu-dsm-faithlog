import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { createHash, randomBytes } from 'node:crypto'
import * as webpush from 'web-push'
import { validPushSubscription } from './notifications'
import { failServerRead } from './server-errors'
import { createClient as sessionClient } from '@/utils/supabase/server'
import { assertMaintenanceAccess } from './maintenance-server'
import { maintenanceConfig, maintenanceError } from './maintenance'

export function notificationAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw Object.assign(new Error('알림 서버 설정이 필요합니다.'), { code: 'INVALID_CONFIGURATION' })
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: {
    fetch: async (input, init) => {
      const mode = maintenanceConfig().mode
      if (mode === 'locked') throw maintenanceError()
      const access = await assertMaintenanceAccess(await sessionClient({ authOnly: true }))
      const headers = new Headers(init?.headers)
      headers.delete('x-maintenance-operator')
      if (access.verifier) headers.set('x-maintenance-operator', access.verifier)
      return fetch(input, { ...init, headers })
    },
  } })
}

export function pushConfigured() {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY &&
    process.env.VAPID_SUBJECT && process.env.SUPABASE_SERVICE_ROLE_KEY)
}

export async function deviceKey(create = false) {
  const jar = await cookies()
  let token = jar.get('faithlog_push_device')?.value
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    if (!create) return null
    token = randomBytes(32).toString('hex')
    jar.set('faithlog_push_device', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365 })
  }
  return createHash('sha256').update(token).digest('hex')
}

export async function detachPushDevice(userId?: string) {
  const key = await deviceKey()
  if (!key || !process.env.SUPABASE_SERVICE_ROLE_KEY) return
  let query = notificationAdmin().from('push_devices').delete().eq('device_key', key)
  if (userId) query = query.eq('user_id', userId)
  const { error } = await query
  if (error) failServerRead('auth.device.detach', error)
}

export async function sendPush(subscription: unknown, payload: object, ttl: number, topic?: string) {
  if (maintenanceConfig().mode === 'locked') throw maintenanceError()
  await assertMaintenanceAccess(await sessionClient({ authOnly: true }))
  if (!validPushSubscription(subscription)) throw new Error('invalid_subscription')
  return webpush.sendNotification(subscription, JSON.stringify(payload), {
    vapidDetails: { subject: process.env.VAPID_SUBJECT!, publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, privateKey: process.env.VAPID_PRIVATE_KEY! },
    TTL: Math.max(0, Math.floor(ttl)), timeout: 8000, urgency: 'normal', topic,
  })
}

export function pushFailure(error: unknown): { result: string; code: string } {
  const status = (error as { statusCode?: number })?.statusCode
  if (status === 404 || status === 410) return { result: 'gone', code: String(status) }
  if (status === 429 || (status && status >= 500)) return { result: 'retry', code: String(status) }
  // shortcut: a transport error may follow provider acceptance; avoid duplicate retries until delivery receipts are available.
  return { result: status ? 'failed' : 'unknown', code: status ? String(status) : 'transport_unknown' }
}
