/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./helpers/action-errors.cjs')
const crypto = require('node:crypto')
const secret = 'a'.repeat(43)
const reference = 'FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const env = { ERROR_LOG_READ_TOKEN: secret, NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'server-only-key' }
const windowQuery = 'from=2026-12-20T00:00:00Z&to=2026-12-24T00:00:00Z'
function reader(fetcher, overrides = {}) {
  return load('src/lib/error-log-reader.ts', {
    'node:crypto': crypto,
    './server-errors': load('src/lib/server-errors.ts'),
    './maintenance': { maintenanceConfig: () => ({ mode: 'off' }) },
  }, [], { URL, Response, AbortSignal, process: { env: { ...env, ...overrides } }, fetch: fetcher })
}
const request = (query = windowQuery, token = secret) => new Request(`https://app.test/api/operator/error-logs?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
const dbResponse = (rows, total = rows.length) => Response.json(rows, { headers: { 'content-range': `0-${Math.max(0, rows.length - 1)}/${total}` } })

const diagnostics = () => ({
  pageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', errorIndex: 1, online: true,
  visibility: 'visible', displayMode: 'standalone', clientDeploymentId: 'dpl_client',
  request: { kind: 'server_action', measurement: 'fetch_headers', durationMs: 125, httpStatus: null, serverDeploymentId: 'unknown' },
  recentRequests: [],
})

test('reader accepts the actual collector-enriched stored diagnostics without weakening client validation', async () => {
  let stored
  const collector = load('src/app/api/errors/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'actor' } }, error: null }) } }) },
    '@/lib/error-store': { errorStoreRpc: async (_name, args) => { stored = args; return { ok: true, value: true } } },
    '@/lib/error-telemetry': { ...load('src/lib/error-telemetry.ts'), serverDeploymentId: () => 'dpl_collector' },
  }, [], { URL, Response })
  const report = { reference, timestamp: new Date().toISOString(), operation: 'browser.action', route: '/app/checklist', action: 'savePrayerRecord', failureType: 'network_error', reportId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', diagnostics: diagnostics() }
  const saved = await collector.POST(new Request('https://app.test/api/errors', {
    method: 'POST', headers: { origin: 'https://app.test' }, body: JSON.stringify(report),
  }))
  assert.equal(saved.status, 204)
  assert.equal(stored.p_diagnostic.collectorDeploymentId, 'dpl_collector')
  const result = reader(null).projectObservation({ kind: 'error', data: stored.p_diagnostic })
  assert.equal(result.diagnosticUnavailable, false)
  assert.equal(result.data.collectorDeploymentId, 'dpl_collector')
  assert.equal(result.data.request.durationMs, 125)
  const telemetry = load('src/lib/error-telemetry.ts')
  assert.equal(telemetry.validBrowserDiagnostics(stored.p_diagnostic), false)
  assert.equal(telemetry.validBrowserDiagnostics(report.diagnostics), true)
})

test('stored diagnostics preserve legacy and recovery data but reject unknown fields and unsafe nested data', () => {
  const api = reader(null)
  const legacy = api.projectObservation({ kind: 'error', data: diagnostics() })
  assert.equal(legacy.diagnosticUnavailable, false)
  assert.equal(legacy.data.collectorDeploymentId, undefined)
  const recovery = api.projectObservation({ kind: 'recovery', data: {
    pageId: diagnostics().pageId, attemptId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', method: 'retry', outcome: 'page_rendered',
    diagnostics: { ...diagnostics(), collectorDeploymentId: 'dpl_collector' },
  } })
  assert.equal(recovery.data.diagnostics.request.durationMs, 125)
  const unsafeBuild = api.projectObservation({ kind: 'error', data: { ...diagnostics(), collectorDeploymentId: 'private-token url=https://private.test' } })
  assert.equal(unsafeBuild.data.collectorDeploymentId, 'unknown')
  assert.doesNotMatch(JSON.stringify(unsafeBuild), /private-token|private.test/)
  for (const data of [
    { ...diagnostics(), collectorDeploymentId: 'dpl_collector', actor: 'private-user' },
    { ...diagnostics(), request: { ...diagnostics().request, url: 'https://private.test' } },
    { ...diagnostics(), request: { ...diagnostics().request, durationMs: -1 } },
  ]) assert.equal(api.projectObservation({ kind: 'error', data }).diagnosticUnavailable, true)
})

test('reader rejects missing/wrong auth and bad config before any DB request', async () => {
  let calls = 0
  const api = reader(async () => { calls++; throw Error('must not query') })
  assert.equal((await api.handleErrorLogRead(request(windowQuery, ''))).status, 401)
  assert.equal((await api.handleErrorLogRead(request(windowQuery, 'wrong'))).status, 401)
  assert.equal((await reader(null, { ERROR_LOG_READ_TOKEN: '' }).handleErrorLogRead(request())).status, 503)
  assert.equal(calls, 0)
})

test('reader validates filters and bounds before DB access; no arbitrary projection/table/SQL', async () => {
  const api = reader(async () => { throw Error('must not query') })
  for (const query of [windowQuery + '&table=users', windowQuery + '&page=20', windowQuery + '&operation=x%2Cy', windowQuery + '&severity=all',
    windowQuery + '&category=secret', windowQuery + '&page=1&page=2', 'from=2026-01-01T00:00:00Z&to=2026-12-01T00:00:00Z', 'from=bad&to=bad',
    `reference=${reference}&page=0`, 'reference=bad']) {
    assert.equal((await api.handleErrorLogRead(request(query))).status, 400, query)
  }
})

test('reader bypasses session refresh middleware even with stale cookies; maintenance blocks its handler', async () => {
  const middleware = load('src/utils/supabase/middleware.ts', {
    '@supabase/ssr': { createServerClient() { throw Error('reader must not initialize auth') } },
    'next/server': { NextResponse: { next: () => new Response(null) } },
    '@/lib/auth-server': { readAuthUser() { throw Error('reader must not refresh auth') } },
    '@/lib/maintenance': { maintenanceConfig: () => ({ mode: 'locked' }) },
  }, [], { Response, process: { env: {} } })
  assert.equal((await middleware.updateSession({ nextUrl: { pathname: '/api/operator/error-logs' } })).status, 200)
  const locked = load('src/lib/error-log-reader.ts', {
    'node:crypto': crypto, './server-errors': load('src/lib/server-errors.ts'),
    './maintenance': { maintenanceConfig: () => ({ mode: 'locked' }) },
  }, [], { URL, Response, AbortSignal, process: { env }, fetch: () => { throw Error('must not query') } })
  assert.equal((await locked.handleErrorLogRead(request())).status, 503)
})

test('reader reports the hard page cap and never accepts a missing DB count as an empty result', async () => {
  const last = await reader(async () => dbResponse(Array.from({ length: 100 }, () => ({})), 2001)).handleErrorLogRead(request(windowQuery + '&page=19'))
  const body = await last.json()
  assert.equal(body.nextPage, null)
  assert.equal(body.truncated, true)
  assert.equal((await reader(async () => Response.json([])).handleErrorLogRead(request())).status, 503)
})

test('summary reads one bounded page using GET only and excludes actor/free-form diagnostics', async () => {
  const calls = []
  const api = reader(async (url, options) => {
    calls.push({ url: new URL(url), options })
    return dbResponse([{ reference, occurred_at: '2026-12-23T00:00:00Z', received_at: '2026-12-23T00:00:01Z', actor: 'private-user', record: {
      operation: 'contactPosts', category: 'authentication', severity: 'warning', message: 'private memo', route: '/app/cell/private-person?token=secret', status: 400,
    } }], 150)
  })
  const response = await api.handleErrorLogRead(request(windowQuery + '&operation=contactPosts&severity=warning'))
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(body.total, 150)
  assert.equal(body.nextPage, 1)
  assert.equal(body.records[0].route, '/app/cell/:id')
  assert.doesNotMatch(JSON.stringify(body), /private-user|private memo|private-person|token=secret|server-only-key/)
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(calls[0].options.redirect, 'error')
  assert.equal(calls[0].url.pathname, '/rest/v1/app_errors')
  assert.equal(calls[0].url.searchParams.get('record->>operation'), 'eq.contactPosts')
  assert.equal(calls[0].url.searchParams.get('limit'), '100')
  assert.ok(calls[0].url.searchParams.get('and').includes('occurred_at.lt.2026-12-24T00:00:00.000Z'))
})

test('detail reads only the exact reference and sanitized recovery; upstream failure is not empty success', async () => {
  const calls = []
  const api = reader(async (url, options) => {
    calls.push({ url: new URL(url), options })
    return calls.length === 1 ? dbResponse([{ reference, sources: ['server', 'browser', 'private-source'], record: { message: 'user input secret', details: 'JWT expired', context: { stage: 'auth.getUser', rawToken: 'private-key' } } }])
      : dbResponse([{ actor: 'private-actor', kind: 'recovery', observed_at: '2026-12-23T00:00:00Z', data: {
        pageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', attemptId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', method: 'reload', outcome: 'page_rendered', arbitrary: 'private-memo',
      } }], 101)
  })
  const result = await api.handleErrorLogRead(request(`reference=${reference}`))
  const body = await result.json()
  assert.equal(body.observationsTruncated, true)
  assert.deepEqual(body.sources, ['server', 'browser'])
  assert.equal(body.record.message, '[omitted: free-form diagnostic]')
  assert.equal(body.record.details, 'JWT expired')
  assert.equal(body.record.context.stage, 'auth.getUser')
  assert.equal(body.observations[0].data.outcome, 'page_rendered')
  assert.doesNotMatch(JSON.stringify(body), /private-actor|private-key|private-memo|user input secret/)
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(call.options.method, 'GET')
    assert.equal(call.url.searchParams.get('reference'), `eq.${reference}`)
    assert.doesNotMatch(call.url.searchParams.get('select'), /actor/)
  }
  const failed = await reader(async () => { throw Error('server-only-key private diagnostics') }).handleErrorLogRead(request())
  assert.equal(failed.status, 503)
  assert.deepEqual(await failed.json(), { error: 'log_query_unavailable' })
  const absent = await reader(async () => dbResponse([])).handleErrorLogRead(request(`reference=${reference}`))
  assert.equal(absent.status, 404)
})

test('CLI fetches pages, groups warnings separately, and flags partial/changing results', async () => {
  const { readLogs, queryArgs } = await import('../scripts/read-error-logs.mjs')
  const config = { ERROR_LOG_READ_URL: 'https://app.test', ERROR_LOG_READ_TOKEN: secret }
  const query = queryArgs(['--days', '7'], new Date('2026-12-24T00:00:00Z')).query
  let calls = 0
  const fetcher = async (url, options) => {
    assert.equal(options.method, 'GET')
    assert.equal(options.redirect, 'error')
    assert.equal(new URL(url).searchParams.get('page'), String(calls))
    return Response.json({ version: 1, mode: 'list', page: calls, total: 2, nextPage: calls++ === 0 ? 1 : null, truncated: false,
      records: [{ reference: `reference-${calls}`, occurredAt: '2026-12-23T00:00:00Z', severity: calls === 1 ? 'warning' : 'error', operation: 'login' }] })
  }
  const summary = await readLogs(query, config, fetcher)
  assert.equal(summary.complete, true)
  assert.equal(summary.fetched, 2)
  assert.equal(summary.groups[0].severity, 'error')
  assert.equal(summary.groups[1].severity, 'warning')
  const partial = await readLogs(query, config, async () => Response.json({ version: 1, mode: 'list', page: 0, total: 2010, nextPage: null, truncated: true, records: [] }))
  assert.equal(partial.complete, false)
  assert.ok(partial.warning)
  await assert.rejects(readLogs(query, config, async () => new Response(null, { status: 503 })), /does not mean zero errors/)
  await assert.rejects(readLogs(query, config, async () => { throw Error(secret) }), error => !error.message.includes(secret))
})

test('CLI rejects unsafe destinations, ambiguous dates and unsupported arguments', async () => {
  const { readLogs, queryArgs } = await import('../scripts/read-error-logs.mjs')
  for (const args of [['--days', '31'], ['--days', '1', '--from', 'bad'], ['--from', '2026-12-23'], ['--table', 'users'], ['--reference', reference, '--days', '1'], ['--severity', 'all']]) {
    assert.throws(() => queryArgs(args))
  }
  for (const url of ['http://remote.test', 'https://user:pass@app.test', 'https://app.test/?secret=1']) {
    await assert.rejects(readLogs(new URLSearchParams(), { ERROR_LOG_READ_URL: url, ERROR_LOG_READ_TOKEN: secret }))
  }
  const window = queryArgs(['--from', '2026-12-20T00:00:00+09:00', '--to', '2026-12-21T00:00:00+09:00']).query
  assert.equal(window.get('from'), '2026-12-19T15:00:00.000Z')
})
