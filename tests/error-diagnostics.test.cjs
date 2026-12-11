/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, errorRecord } = require('./helpers/action-errors.cjs')

test('fixed JWT diagnostics survive sanitization without exposing arbitrary token contents', () => {
  const api = load('src/lib/server-errors.ts')
  for (const message of ['JWT expired', 'JWT issued at future', 'JWT not yet valid']) {
    const record = api.buildServerFailure('request.render', { code: 'PGRST303', message })
    assert.equal(record.message, message)
    assert.equal(record.code, 'PGRST303')
    // Keep the outage classification eligible for existing error alerts.
    assert.equal(record.severity, 'error')
    assert.equal(record.category, 'unexpected')
  }
  const record = api.buildServerFailure('read', { code: 'PGRST303', message: 'JWT expired: secret-token', details: 'email@example.test' })
  assert.doesNotMatch(JSON.stringify(record), /secret-token|email@example/)
})

test('nested, aggregate and flattened fetch causes retain only allowlisted network codes', () => {
  const api = load('src/lib/server-errors.ts')
  const root = { message: 'fetch failed', cause: { errors: [
    { code: 'ENOTFOUND', message: 'secret-host.example.test' },
    { code: 'UND_ERR_CONNECT_TIMEOUT', message: '10.0.0.1:443 token=private' },
    { code: 'private-user-code' },
  ] } }
  root.cause.cause = root
  const record = api.buildServerFailure('cron.enqueue_operator_digest', root)
  assert.deepEqual([...record.connectionCodes], ['ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'])
  assert.doesNotMatch(JSON.stringify(record), /secret-host|10\.0\.0|token=private|private-user-code/)
  const flat = api.buildServerFailure('cron.enqueue_operator_digest', { message: 'TypeError: fetch failed', details: 'Caused by: Error: connect ETIMEDOUT 10.0.0.1:443' })
  assert.deepEqual([...flat.connectionCodes], ['ETIMEDOUT'])
  assert.equal(flat.category, 'temporary')
  assert.doesNotMatch(JSON.stringify(flat), /10\.0\.0/)
  const unrelated = api.buildServerFailure('saveReflection', { code: 'P0001', message: 'private input', details: 'ETIMEDOUT from user memo' })
  assert.equal(unrelated.connectionCodes.length, 0)
})

test('named browser actions are recorded once without retrying or submitting input values', async () => {
  let called = 0
  const storage = new Map()
  const errors = load('src/lib/client-errors.ts', {}, [], {
    location: { pathname: '/app/checklist' }, navigator: { onLine: true }, setTimeout: () => 1,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  })
  const api = load('src/lib/client-action.ts', { './client-errors': errors })
  const result = await api.callAction('toggleRecord', async () => { called++; throw new TypeError('Failed to fetch') })
  const [report] = JSON.parse([...storage.values()][0])
  assert.equal(called, 1)
  assert.equal(report.reference, result.reference)
  assert.equal(report.action, 'toggleRecord')
  assert.equal(report.failureType, 'network_error')
  assert.equal(errorRecord.validClientError(report), true)
  assert.equal(errorRecord.validClientError({ ...report, action: 'private memo' }), false)
  assert.equal(errorRecord.validClientError({ ...report, failureType: 'private text' }), false)
  assert.equal(errorRecord.validClientError({ ...report, message: 'private memo' }), false)
})

test('browser failure types distinguish known signals without persisting free-form errors', () => {
  const api = load('src/lib/client-errors.ts', {}, [], { navigator: { onLine: true } })
  for (const [error, expected] of [
    [{ message: 'Failed to find Server Action "private-id". This request might be from an older deployment.' }, 'deployment_mismatch'],
    [{ name: 'TimeoutError' }, 'timeout'], [{ name: 'AbortError' }, 'aborted'],
    [{ name: 'ChunkLoadError', message: 'private asset URL' }, 'asset_load'],
    [{ message: 'An unexpected response was received from the server.' }, 'unexpected_response'],
    [{ message: 'private detail' }, 'unknown'],
  ]) assert.equal(api.clientFailureType(error), expected)
  const offline = load('src/lib/client-errors.ts', {}, [], { navigator: { onLine: false } })
  assert.equal(offline.clientFailureType({}), 'offline')
})

test('collector reconstructs named diagnostics on the server and rejects unrecognized action/type fields', async () => {
  let saved
  const api = load('src/app/api/errors/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'actual-user' } } }) } }) },
    '@/lib/error-store': { errorStoreRpc: async (_name, args) => { saved = args.p_record; return { ok: true, value: true } } },
  }, [], { URL, Response })
  const report = { reference: 'FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', timestamp: new Date().toISOString(), operation: 'browser.action', route: '/app/checklist', action: 'updateRecordMemo', failureType: 'timeout' }
  const request = value => ({ url: 'https://app.test/api/errors', headers: new Headers({ origin: 'https://app.test' }), text: async () => JSON.stringify(value) })
  assert.equal((await api.POST(request(report))).status, 204)
  assert.equal(saved.action, 'updateRecordMemo')
  assert.equal(saved.failureType, 'timeout')
  assert.equal((await api.POST(request({ ...report, action: 'memo contents' }))).status, 400)
})

test('job success schedules recovery marking; failure and thrown requests are neither marked nor retried', async () => {
  const tasks = [], marks = [], logs = []
  const api = load('src/lib/job-diagnostics.ts', {
    'next/server': { after: task => tasks.push(task) },
    './error-store': { errorStoreRpc: async (...args) => { marks.push(args); return { ok: true, value: 1 } } },
  }, logs)
  let calls = 0
  const op = 'cron.enqueue_operator_digest'
  await api.observeJob(op, async () => { calls++; return { error: null } })
  assert.equal(tasks.length, 1)
  assert.equal(marks.length, 0)
  await tasks[0]()
  assert.equal(marks[0][0], 'mark_error_job_recovered')
  assert.equal(marks[0][1].p_operation, op)
  assert.ok(Number.isFinite(Date.parse(marks[0][1].p_started_at)))
  await api.observeJob(op, async () => { calls++; return { error: { code: '08006' } } })
  await assert.rejects(api.observeJob(op, async () => { calls++; throw new Error('fetch failed') }))
  assert.equal(calls, 3)
  assert.equal(tasks.length, 1)
  const unavailable = load('src/lib/job-diagnostics.ts', { 'next/server': { after() { throw new Error('no request context') } } }, logs)
  assert.equal((await unavailable.observeJob(op, async () => ({ error: null }))).error, null)
  assert.equal(logs.at(-1).event, 'job_diagnostic_failed')
})
