/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, errorRecord } = require('./helpers/action-errors.cjs')
const helpers = load('src/lib/error-alerts.ts', { './error-record': errorRecord })
const reference = 'FL-configuration-10000000-0000-4000-8000-000000000001'
const job = { id: 'job', token: 'lease', endpoint: 'https://example.test/push', keys: {}, expires_at: new Date(Date.now() + 60000).toISOString(),
  round: 'round', reference, operation: 'claimPerfectWeekBonus', category: 'configuration', browser: false, occurrences: 2, occurred_at: new Date().toISOString(), phase: 'first' }

test('error push payload uses allowlisted labels and links only to protected local error search', () => {
  const payload = helpers.errorAlertPayload(job)
  assert.match(payload.body, /주간 올체크 보상/)
  assert.match(payload.body, /서버 설정 오류/)
  assert.match(payload.url, /q=FL-configuration-/)
  const hostile = helpers.errorAlertPayload({ ...job, operation: 'secret@email.test', category: 'table private_records', reference: 'https://evil.test', browser: true })
  assert.match(hostile.body, /브라우저에서 보고됨/)
  assert.doesNotMatch(JSON.stringify(hostile), /secret@email|private_records|evil.test/)
  assert.equal(helpers.errorAlertPath('//evil.test'), '/app/operator/analytics#error-records')
})

function worker({ enabled = true, configured = true, failure = null, dbError = null } = {}) {
  const calls = [], sent = [], logs = []
  let claimed = false
  const server = load('src/lib/error-alerts-server.ts', {
    'node:crypto': require('node:crypto'), './error-alerts': helpers,
    './notifications-server': {
      notificationAdmin: () => ({ rpc: async (name, args) => {
        calls.push([name, args])
        if (name === dbError) return { error: { message: 'private SQL must not escape' } }
        if (name === 'claim_error_alert' && !claimed) { claimed = true; return { data: job } }
        return { data: null, error: null }
      } }), pushConfigured: () => configured,
      sendPush: async (_subscription, payload) => { sent.push(payload); if (failure) throw failure },
      pushFailure: () => ({ result: 'retry', code: '503' }),
    },
  }, logs, { process: { env: { ERROR_ALERTS_ENABLED: enabled ? 'true' : '', CRON_SECRET: 'secret' } } })
  return { server, calls, sent, logs }
}

test('worker is opt-in, authenticates cron, acknowledges tokens, and never recursively reports its own failures', async () => {
  const off = worker({ enabled: false })
  assert.equal((await off.server.runErrorAlerts()).enabled, false)
  assert.equal(off.calls.length, 0)
  const active = worker({ failure: new Error('private transport') })
  assert.equal(active.server.errorAlertCronAuthorized(new Request('https://test', { headers: { authorization: 'Bearer wrong' } })), false)
  assert.equal(active.server.errorAlertCronAuthorized(new Request('https://test', { headers: { authorization: 'Bearer secret' } })), true)
  const result = await active.server.runErrorAlerts()
  assert.equal(result.processed, 1)
  assert.equal(result.failed, true)
  const finish = active.calls.find(([name]) => name === 'finish_error_alert')[1]
  assert.equal(finish.p_token, 'lease'); assert.equal(finish.p_result, 'retry')
  const failed = worker({ dbError: 'enqueue_error_alerts' })
  assert.equal((await failed.server.runErrorAlerts()).failed, true)
  assert.doesNotMatch(JSON.stringify(failed.logs), /private SQL/)
  assert.ok(failed.calls.every(([name]) => name !== 'record_app_error'))
})

test('shared scheduler runs the error lane even when normal notification enqueue fails', async () => {
  let alerts = 0
  const route = load('src/app/api/cron/notifications/route.ts', {
    'node:crypto': require('node:crypto'), '@/lib/notifications': {},
    '@/lib/action-errors': { actionFailure: () => ({ error: '일시 장애' }) },
    '@/lib/error-alerts-server': { errorAlertCronAuthorized: () => true, runErrorAlerts: async () => { alerts++; return { failed: false, processed: 1 } } },
    '@/lib/notifications-server': { pushConfigured: () => true, notificationAdmin: () => ({ rpc: async () => ({ error: {} }) }) },
  }, [], { process: { env: { CRON_SECRET: 'secret' } }, Response })
  const result = await route.GET(new Request('https://test', { headers: { authorization: 'Bearer secret' } }))
  assert.equal(result.status, 503); assert.equal(alerts, 1)
  assert.equal((await result.json()).errorAlerts.processed, 1)
})

test('preference and test actions require operator authorization before any privileged device access', async () => {
  let privileged = 0
  const actions = load('src/app/app/operator/analytics/error-alert-actions.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'member' } } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }) },
    '@/lib/notifications-server': { notificationAdmin: () => { privileged++ } },
    '@/lib/error-alerts-server': { errorAlertsEnabled: () => true }, 'next/cache': {},
  })
  assert.match((await actions.setErrorAlerts(true)).error, /운영자/)
  assert.match((await actions.testErrorAlert()).error, /운영자/)
  assert.equal(privileged, 0)
})

test('test push reserves only the operator current device and returns no private transport details', async () => {
  const filters = [], sends = []
  const chain = new Proxy({}, { get: (_, key) => key === 'then' ? resolve => resolve({ data: { endpoint: 'current-device', keys: {} } }) : (...args) => { filters.push([key, ...args]); return chain } })
  const actions = load('src/app/app/operator/analytics/error-alert-actions.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'operator' } }) }) }) }) }) },
    '@/lib/notifications-server': { deviceKey: async () => 'own-cookie', pushConfigured: () => true,
      notificationAdmin: () => ({ from: () => chain }), sendPush: async (device, payload) => { sends.push([device, payload]); throw new Error('private endpoint detail') },
      pushFailure: () => ({ result: 'unknown' }),
    },
    '@/lib/error-alerts-server': { errorAlertsEnabled: () => true }, 'next/cache': {},
  })
  const result = await actions.testErrorAlert()
  assert.match(result.error, /접수하지 못/)
  assert.doesNotMatch(result.error, /private endpoint/)
  assert.ok(filters.some(([key, field, value]) => key === 'eq' && field === 'device_key' && value === 'own-cookie'))
  assert.ok(filters.some(([key, field, value]) => key === 'eq' && field === 'user_id' && value === 'operator'))
  assert.ok(filters.some(([key, field]) => key === 'lte' && field === 'test_after'))
  assert.equal(sends.length, 1)
  assert.match(sends[0][1].body, /실제 장애가 아닙니다/)
})

test('login preserves only the exact operator error search destination, never arbitrary URLs', async () => {
  let destination
  const actions = load('src/app/auth/actions.ts', {
    '@/lib/action-errors': { actionFailure: (_operation, error) => { throw error } },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { signInWithPassword: async () => ({ error: null }) } }) },
    '@/lib/notifications-server': { detachPushDevice: async () => {} },
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect: path => { destination = path; throw new Error('redirect') } },
  })
  for (const next of [helpers.errorAlertPath(reference), '//evil.test', '/app/operator/analytics?days=30&q=forged#error-records', helpers.errorAlertPath(reference) + '&external=https://evil.test']) {
    const form = new FormData(); form.set('next', next)
    await assert.rejects(actions.login(form), /redirect/)
    assert.equal(destination, next === helpers.errorAlertPath(reference) ? next : '/app/dashboard')
  }
})
