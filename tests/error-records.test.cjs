/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, errorRecord, actionErrorsWithLogs } = require('./helpers/action-errors.cjs')
const id = 'FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const record = { version: 1, event: 'application_error', reference: id, timestamp: new Date().toISOString(), source: 'server', category: 'temporary', severity: 'error', operation: 'dashboard.read' }

test('server, action, API, job and middleware records use one schema and distinguish warnings', () => {
  const api = load('src/lib/server-errors.ts')
  for (const [operation, source, outcome] of [['dashboard.read', 'server'], ['saveReflection', 'action', { code: 'validation', message: '입력 확인' }], ['device.register', 'api'], ['cron.send_push', 'job'], ['middleware.auth', 'middleware']]) {
    const result = api.buildServerFailure(operation, { code: '08006', message: 'private memo', details: 'token=secret' }, id, '/app/shepherd/secret-name?token=secret', outcome)
    assert.equal(result.version, 1)
    assert.equal(result.source, source)
    assert.equal(result.reference, id)
    assert.equal(result.severity, outcome ? 'warning' : 'error')
    assert.equal(result.route, '/app/shepherd/:id')
    assert.doesNotMatch(JSON.stringify(result), /private memo|token=secret|secret-name/)
  }
  const first = api.buildServerFailure('request.render', {}, '12345')
  const second = api.buildServerFailure('request.render', {}, '12345')
  assert.equal(first.digest, '12345')
  assert.notEqual(first.reference, second.reference)
  assert.equal(api.buildServerFailure('cron.send_push', { statusCode: 503 }).category, 'temporary')
  assert.equal(api.buildServerFailure('cron.send_push', { statusCode: 410 }).status, 410)
})

test('server logger schedules durable work after the response and keeps console fallback', async () => {
  const tasks = [], saved = [], logs = []
  const api = load('src/lib/server-errors.ts', {
    'next/server': { after: task => tasks.push(task) },
    './error-store': { persistErrorRecord: async record => { saved.push(record); return false } },
  }, logs)
  assert.equal(api.logServerFailure('dashboard.read', { code: '08006' }, id), id)
  assert.equal(saved.length, 0)
  assert.equal(logs[0].reference, id)
  await tasks[0]()
  assert.equal(saved[0].reference, id)
  const unavailable = load('src/lib/server-errors.ts', { 'next/server': { after() { throw new Error('no context') } } }, logs)
  assert.doesNotThrow(() => unavailable.logServerFailure('read', {}))
  assert.equal(logs.at(-1).reason, 'schedule_unavailable')
})

test('error store failures are bounded, redact credentials and never recursively use the logger', async () => {
  const logs = [], calls = []
  const store = load('src/lib/error-store.ts', {}, logs, {
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'private-key' } },
    AbortSignal,
    fetch: async (url, options) => { calls.push([url, options]); throw new Error('private-key connection details') },
  })
  assert.equal(await store.persistErrorRecord(record), false)
  assert.equal(calls.length, 1)
  assert.match(calls[0][0], /record_app_error$/)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].reference, id)
  assert.doesNotMatch(JSON.stringify(logs), /private-key|connection details/)
})

test('expired push subscriptions are recorded as warnings, not service outages', () => {
  const logs = []
  const result = actionErrorsWithLogs(logs).actionFailure('cron.send_push', { statusCode: 410, message: 'private endpoint URL' })
  assert.equal(result.code, 'not_found')
  assert.equal(logs[0].source, 'job')
  assert.equal(logs[0].severity, 'warning')
  assert.equal(logs[0].status, 410)
  assert.doesNotMatch(JSON.stringify(logs), /private endpoint/)
})

test('browser reports exclude arbitrary messages, persist offline and drain without recursively reporting failures', async () => {
  const storage = new Map(), sent = [], navigator = { onLine: false }
  const api = load('src/lib/client-errors.ts', {}, [], {
    location: { pathname: '/app/shepherd/private-person?token=secret' }, navigator, AbortSignal,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    setTimeout: () => 1,
    fetch: async (_url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, status: 204 } },
  })
  const failure = Object.assign(new Error('private memo token=secret'), { name: 'TypeError' })
  const reference = api.reportClientError('browser.action', failure)
  api.reportClientError('browser.action', failure)
  assert.equal(JSON.parse([...storage.values()][0]).length, 1)
  await api.flushClientErrors()
  assert.equal(sent.length, 0)
  navigator.onLine = true
  await api.flushClientErrors()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].reference, reference)
  assert.equal(sent[0].route, '/app/shepherd/:id')
  assert.doesNotMatch(JSON.stringify(sent), /private memo|token=secret|private-person/)
  assert.equal(JSON.parse([...storage.values()][0]).length, 0)
})

test('browser report validation rejects payload injection, stale reports and unnormalized paths', () => {
  const report = { reference: id, timestamp: new Date().toISOString(), operation: 'browser.action', route: '/app/checklist' }
  assert.equal(errorRecord.validClientError(report), true)
  for (const bad of [{ ...report, message: 'secret' }, { ...report, source: 'server' }, { ...report, route: '/app?secret=x' }, { ...report, timestamp: '2000-01-01' }, { ...report, operation: 'forged' }]) assert.equal(errorRecord.validClientError(bad), false)
})

test('collection requires same-origin authentication and reconstructs browser records on the server', async () => {
  let user = null, captured
  const route = load('src/app/api/errors/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }) },
    '@/lib/error-store': { errorStoreRpc: async (name, args) => { captured = [name, args]; return { ok: true, value: true } } },
  }, [], { Response, URL })
  const report = { reference: id, timestamp: new Date().toISOString(), operation: 'browser.action', route: '/app/checklist' }
  const request = (value = report, origin = 'https://app.test') => ({ url: 'https://app.test/api/errors', headers: new Headers({ origin }), text: async () => JSON.stringify(value) })
  assert.equal((await route.POST(request(report, 'https://attacker.test'))).status, 403)
  assert.equal((await route.POST(request())).status, 401)
  user = { id: 'actual-user' }
  assert.equal((await route.POST(request({ ...report, actor: 'forged' }))).status, 400)
  assert.equal((await route.POST(request())).status, 204)
  assert.equal(captured[1].p_actor, 'actual-user')
  assert.equal(captured[1].p_record.source, 'browser')
  assert.equal(captured[1].p_record.version, 1)
})
