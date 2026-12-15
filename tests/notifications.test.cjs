/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')

function load(file, imports = {}, globals = {}) {
  const context = { exports: {}, require: name => {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === '@/lib/job-diagnostics') return { observeJob: (_operation, run) => run() }
    if (Object.hasOwn(imports, name)) return imports[name]
    if (name === '@/lib/maintenance-job') return require('./helpers/maintenance.cjs').job
    if (name === '@/lib/error-alerts-server') return { errorAlertCronAuthorized: request => request.headers.get('authorization') === 'Bearer secret', runErrorAlerts: async () => ({ processed: 0, failed: false, enabled: false }) }
    throw new Error(`Unexpected import ${name}`)
  }, URL, Intl, Response, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  return context.exports
}
const helpers = load('src/lib/notifications.ts')
test('schedule validates recurrence and grapheme limits including emoji', () => {
  const valid = { community_id: 'c', campaign_id: 'p', enabled: true, start_time: '07:00', interval_hours: 3, messages: [{ title: '🙏'.repeat(40), body: '함께 기도해요' }] }
  assert.ok(helpers.validPrayerNotification(valid))
  for (const start_time of ['', '25:00', '9:00', '12:60', null]) {
    assert.equal(helpers.validPrayerNotification({ ...valid, start_time }), false)
  }
  for (const interval_hours of [0, -1, 4, 5, 1.5, '3', null]) assert.equal(helpers.validPrayerNotification({ ...valid, interval_hours }), false)
  assert.equal(helpers.validPrayerNotification({ ...valid, messages: [{ title: '🙏'.repeat(41), body: 'text' }] }), false)
  assert.equal(helpers.validPrayerNotification({ ...valid, messages: [{ title: ' ', body: 'text' }] }), false)
})

test('push endpoint validation rejects SSRF and malformed key material', () => {
  const keys = { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) }
  for (const endpoint of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/a']) {
    assert.ok(helpers.validPushSubscription({ endpoint, keys }))
  }
  for (const endpoint of ['http://fcm.googleapis.com/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com.evil.test/a', 'https://evilpush.apple.com/a', 'https://user:pass@fcm.googleapis.com/a', 'https://fcm.googleapis.com:444/a']) {
    assert.equal(helpers.validPushSubscription({ endpoint, keys }), false)
  }
  assert.equal(helpers.validPushSubscription({ endpoint: 'https://web.push.apple.com/a', keys: {} }), false)
})

test('invalid settings never reach RPC; successful writes refresh both admin surfaces', async () => {
  const writes = [], refreshes = []
  const actions = load('src/app/app/notifications/actions.ts', {
    '@/lib/notifications': helpers,
    '@/utils/supabase/server': { createClient: async () => ({ rpc: async (...args) => { writes.push(args); return { error: null } } }) },
    'next/cache': { revalidatePath: path => refreshes.push(path) },
  })
  assert.ok((await actions.savePrayerNotification({})).error)
  assert.equal(writes.length, 0)
  assert.ok((await actions.savePrayerNotification({ community_id: 'c', campaign_id: 'p', start_time: '21:00', interval_hours: 1, messages: helpers.DEFAULT_PRAYER_MESSAGES, enabled: true })).success)
  assert.equal(writes[0][0], 'save_recurring_prayer_notification')
  assert.equal(writes[0][1].p_start_time, '21:00')
  assert.equal(writes[0][1].p_interval_hours, 1)
  assert.deepEqual(refreshes, ['/app/admin', '/app/operator/communities/c/manage'])
})

test('recurrence covers every minute anchor and allowed cadence, including midnight', () => {
  for (let minute = 0; minute < 1440; minute++) {
    const start = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
    for (const interval of helpers.PRAYER_INTERVAL_HOURS) {
      const times = helpers.prayerNotificationTimes(start, interval)
      assert.equal(times.length, 24 / interval)
      assert.equal(new Set(times).size, times.length)
      assert.equal(times[0], start)
      for (let i = 1; i < times.length; i++) {
        const asMinutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
        assert.equal((asMinutes(times[i]) - asMinutes(times[i - 1]) + 1440) % 1440, interval * 60)
      }
    }
  }
  assert.equal(helpers.prayerNotificationTimes('07:00', 3).join(','), '07:00,10:00,13:00,16:00,19:00,22:00,01:00,04:00')
})

test('all 120 supplied messages are selectable and valid notification content', () => {
  const { PRAYER_MESSAGE_CATEGORIES: groups } = load('src/lib/prayer-notification-messages.ts')
  assert.equal(groups.length, 4)
  assert.equal(groups.reduce((sum, group) => sum + group.messages.length, 0), 120)
  for (const group of groups) {
    assert.equal(group.messages.length, 30)
    assert.equal(new Set(group.messages.map(m => m.body)).size, 30)
    assert.ok(group.messages.every(helpers.validNotificationMessage))
    assert.ok(group.messages.every(m => !m.body.includes('\\!')))
  }
  assert.equal(groups[0].messages[0].body, '🚨 기도 안 하고 지나가려는 당신, 주님이 보고 계십니다.')
  assert.equal(groups[3].messages[29].body, '오늘도 주님과 사랑에 빠질 시간이에요. 기도하러 가요. ♡')
})

test('message reorder preserves content, handles boundaries and never mutates the original', () => {
  const messages = ['first', 'second', 'third']
  assert.equal(helpers.moveNotificationMessage(messages, 0, 2).join(','), 'second,third,first')
  assert.equal(helpers.moveNotificationMessage(messages, 2, 0).join(','), 'third,first,second')
  assert.equal(helpers.moveNotificationMessage(messages, 0, -1).join(','), messages.join(','))
  assert.equal(messages.join(','), 'first,second,third')
})

test('cron rejects missing and forged credentials before touching database', async () => {
  let called = false
  const route = load('src/app/api/cron/notifications/route.ts', {
    'node:crypto': require('node:crypto'), '@/lib/notifications': helpers,
    '@/lib/notifications-server': { notificationAdmin() { called = true }, pushConfigured: () => false },
  }, { process: { env: { CRON_SECRET: 'secret' } } })
  for (const value of ['', 'Bearer wrong']) {
    assert.equal((await route.GET(new Request('https://example.test/api/cron/notifications', { headers: { authorization: value } }))).status, 401)
  }
  assert.equal(called, false)
})

test('authorized cron uses claimed snapshots and records provider outcomes', async () => {
  const items = ['accepted', 'retry'].map(id => ({ id, token: 'claim', endpoint: 'https://web.push.apple.com/a', keys: {}, title: id,
    body: 'message', campaign: 'campaign', round: id, expires_at: new Date(Date.now() + 60000).toISOString() }))
  const finished = [], payloads = []
  const route = load('src/app/api/cron/notifications/route.ts', {
    'node:crypto': require('node:crypto'), '@/lib/notifications': helpers,
    '@/lib/notifications-server': {
      pushConfigured: () => true,
      notificationAdmin: () => ({ rpc: async (name, args) => {
        if (name === 'claim_notification_type') return { data: items.shift() || null }
        if (name === 'closure_delivery_allowed') return { data: true, error: null }
        if (name === 'finish_notification_delivery') finished.push(args)
        return { error: null }
      } }),
      sendPush: async (_, payload) => { payloads.push(payload); if (payload.title === 'retry') throw new Error('busy') },
      pushFailure: () => ({ result: 'retry', code: '503' }),
    },
  }, { process: { env: { CRON_SECRET: 'secret' } } })
  const result = await route.GET(new Request('https://example.test/api/cron/notifications', { headers: { authorization: 'Bearer secret' } }))
  assert.equal(result.status, 200)
  assert.equal((await result.json()).processed, 2)
  assert.deepEqual(finished.map(v => v.p_result).sort(), ['accepted', 'retry'])
  assert.ok(payloads.every(v => v.url === '/app/notifications/open?campaign=campaign'))
})

test('device writes enforce origin and session before accessing server credentials', async () => {
  let signedIn = false, touched = false
  const route = load('src/app/api/notifications/device/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn ? { id: 'user' } : null } }) } }) },
    '@/lib/notifications': helpers,
    '@/lib/notifications-server': { pushConfigured: () => { touched = true; return false } },
  })
  assert.equal((await route.POST(new Request('https://example.test/api/notifications/device', { method: 'POST', headers: { origin: 'https://evil.test' } }))).status, 403)
  assert.equal((await route.POST(new Request('https://example.test/api/notifications/device', { method: 'POST', headers: { origin: 'https://example.test' } }))).status, 401)
  assert.equal(touched, false)
  signedIn = true
  assert.equal((await route.POST(new Request('https://example.test/api/notifications/device', { method: 'POST', headers: { origin: 'https://example.test' } }))).status, 503)
})

test('service worker displays push and refuses cross-origin navigation', async () => {
  const events = {}, shown = [], opened = []
  const self = { location: { origin: 'https://faithlog.test' }, addEventListener: (name, fn) => { events[name] = fn },
    registration: { showNotification: async (...args) => shown.push(args) },
    clients: { matchAll: async () => [], openWindow: async url => opened.push(url) } }
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), { self, URL })
  let pending
  events.push({ data: { json: () => ({ title: '기도 시간', body: '함께해요', url: '/app/settings' }) }, waitUntil: p => { pending = p } })
  await pending
  assert.equal(shown[0][0], '기도 시간')
  events.notificationclick({ notification: { close() {}, data: { url: 'https://evil.test/app/settings' } }, waitUntil: p => { pending = p } })
  await pending
  assert.equal(opened[0], 'https://faithlog.test/app/dashboard')
})

test('installed web-push can sign and encrypt a notification without a network request', async () => {
  const push = await import('web-push')
  const crypto = require('node:crypto')
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys()
  const vapid = push.generateVAPIDKeys()
  const request = push.generateRequestDetails({ endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: {
    auth: crypto.randomBytes(16).toString('base64url'), p256dh: ecdh.getPublicKey().toString('base64url'),
  } }, JSON.stringify({ title: 'test' }), { vapidDetails: { subject: 'mailto:test@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 60 })
  assert.ok(request.body.length > 0)
  assert.ok(request.headers.Authorization)
})
