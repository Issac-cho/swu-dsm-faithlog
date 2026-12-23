/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./helpers/action-errors.cjs')
const telemetry = load('src/lib/error-telemetry.ts')

function setup(fetch) {
  const local = new Map(), session = new Map(), sent = []
  const location = { href: 'https://app.test/app/cell?private=secret', origin: 'https://app.test', pathname: '/app/cell' }
  const navigator = { onLine: true, standalone: false }
  const document = { visibilityState: 'visible' }
  let observer
  const globals = { URL, Headers, Request, Response, AbortSignal, location, navigator, document,
    process: { env: { NEXT_PUBLIC_FAITHLOG_DEPLOYMENT_ID: 'dpl_browser123' } },
    window: { fetch: fetch || (async (url, options) => { sent.push([url, JSON.parse(options.body)]); return new Response(null, { status: 204 }) }), matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: key => local.get(key), setItem: (key, value) => local.set(key, value) },
    sessionStorage: { getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key) },
    setTimeout: () => 1, PerformanceObserver: class { constructor(callback) { observer = callback } observe() {} },
  }
  const diagnostic = load('src/lib/browser-diagnostics.ts', { './error-telemetry': load('src/lib/error-telemetry.ts', {}, [], globals) }, [], globals)
  const recorder = () => load('src/lib/client-errors.ts', { './browser-diagnostics': diagnostic }, [], { ...globals, fetch: (...args) => globals.window.fetch(...args) })
  return { diagnostic, recorder, globals, local, session, sent, observe: entries => observer({ getEntries: () => entries }) }
}

test('fetch observation preserves response, body and rejection identity, excludes telemetry/external calls and retains no URLs', async () => {
  const response = new Response('private body', { status: 503, headers: { 'x-nextjs-deployment-id': 'dpl_server456' } })
  const failure = new TypeError('Failed to fetch')
  const calls = []
  const api = setup(async (input, init) => { calls.push([input, init]); if (String(input).includes('reject')) throw failure; return response })
  api.diagnostic.installBrowserDiagnostics()
  const options = { method: 'POST', headers: { 'Next-Action': 'private-action-token', Authorization: 'private-token' }, body: 'private prayer' }
  const observed = await api.globals.window.fetch('/app/cell?private=secret', options)
  assert.equal(observed, response)
  assert.equal(response.bodyUsed, false)
  assert.equal(calls[0][1], options)
  const first = api.diagnostic.browserDiagnostics({})
  assert.equal(first.request.kind, 'unknown') // A nearby request is not the cause.
  assert.equal(first.recentRequests[0].kind, 'server_action')
  assert.equal(first.recentRequests[0].httpStatus, 503)
  assert.equal(first.recentRequests[0].serverDeploymentId, 'dpl_server456')
  await api.globals.window.fetch('/api/errors', options)
  await api.globals.window.fetch('https://supabase.test/auth/v1/user', options)
  assert.equal(api.diagnostic.browserDiagnostics({}).recentRequests.length, 1)
  await assert.rejects(api.globals.window.fetch('/app/cell?reject=true'), error => error === failure)
  const exact = api.diagnostic.browserDiagnostics(failure)
  assert.equal(exact.request.httpStatus, null)
  assert.equal(exact.request.measurement, 'fetch_headers')
  assert.doesNotMatch(JSON.stringify(exact), /private|secret|app\.test|supabase\.test|Authorization/)
  assert.equal(telemetry.validBrowserDiagnostics(exact), true)
})

test('page identity, offline/hidden/PWA state, bounded resources and payload allowlists are explicit', () => {
  const api = setup()
  api.diagnostic.installBrowserDiagnostics()
  for (let i = 0; i < 12; i++) api.observe([{ initiatorType: 'script', name: `https://app.test/_next/static/${i}.js?secret=x`, duration: 12, responseStatus: 0 }])
  api.globals.navigator.onLine = false; api.globals.navigator.standalone = true; api.globals.document.visibilityState = 'hidden'
  const first = api.diagnostic.browserDiagnostics({})
  const second = api.diagnostic.browserDiagnostics({})
  assert.equal(first.pageId, second.pageId)
  assert.equal(second.errorIndex, first.errorIndex + 1)
  assert.equal(first.online, false)
  assert.equal(first.visibility, 'hidden')
  assert.equal(first.displayMode, 'standalone')
  assert.equal(first.clientDeploymentId, 'dpl_browser123')
  assert.equal(first.recentRequests.length, 5)
  assert.equal(first.recentRequests[0].httpStatus, null)
  api.globals.location.pathname = '/app/dashboard'
  const next = api.diagnostic.browserDiagnostics({})
  assert.notEqual(first.pageId, next.pageId)
  assert.equal(next.errorIndex, 1)
  for (const change of [{ online: 'secret' }, { url: 'private' }, { clientDeploymentId: 'https://private.test' }, { errorIndex: -1 }, { request: { ...first.request, httpStatus: 0 } }, { recentRequests: Array(6).fill(first.request) }]) assert.equal(telemetry.validBrowserDiagnostics({ ...first, ...change }), false)
  assert.doesNotMatch(JSON.stringify(first), /secret|static|https/)
})

test('recovery attaches to the original error and survives a reload without replaying work', async () => {
  const api = setup(), recorder = api.recorder()
  const reference = recorder.reportClientError('browser.render', new TypeError('Failed to fetch'))
  recorder.beginErrorRecovery(reference, 'reload')
  const reloaded = api.recorder()
  reloaded.pageRecoveryRendered()
  await reloaded.flushClientErrors()
  assert.deepEqual(api.sent.map(item => item[0]), ['/api/errors', '/api/errors/recovery', '/api/errors/recovery'])
  assert.deepEqual(api.sent.slice(1).map(item => item[1].outcome), ['started', 'page_rendered'])
  assert.ok(api.sent.every(item => item[1].reference === reference))
  assert.equal(api.sent[1][1].attemptId, api.sent[2][1].attemptId)
  assert.equal(api.sent[0][1].diagnostics.pageId, api.sent[1][1].pageId)
  assert.doesNotMatch(JSON.stringify(api.sent), /private=secret|password|token/)
})

test('repeated errors and action retry outcomes are observations, not new success incidents', async () => {
  const api = setup(), recorder = api.recorder()
  const ref = recorder.reportClientError('browser.render', new TypeError('Failed to fetch'))
  recorder.beginErrorRecovery(ref, 'retry')
  recorder.reportClientError('browser.render', new TypeError('Failed to fetch'))
  await recorder.flushClientErrors()
  const recoveries = api.sent.filter(item => item[0].endsWith('/recovery'))
  assert.deepEqual(recoveries.map(item => item[1].outcome), ['started', 'error_again'])
  const other = setup(), actions = other.recorder()
  actions.reportClientError('browser.action', new Error('Failed to fetch'), undefined, 'toggleRecord')
  actions.beginActionRecovery('toggleRecord')
  actions.finishActionRecovery('toggleRecord', 'action_succeeded')
  await actions.flushClientErrors()
  assert.deepEqual(other.sent.filter(item => item[0].endsWith('/recovery')).map(item => item[1].outcome), ['started', 'action_succeeded'])
})

test('collection preserves validated metadata through the dedicated RPC and recovery endpoint verifies origin and identity', async () => {
  const api = setup(), recorder = api.recorder()
  recorder.reportClientError('browser.render', new TypeError('Failed to fetch'))
  const [report] = JSON.parse([...api.local.values()][0])
  let captured, user = { id: 'verified-user' }
  const imports = {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }) },
    '@/lib/error-store': { errorStoreRpc: async (name, args) => { captured = [name, args]; return { ok: true, value: name === 'record_browser_error' ? true : 'stored' } } },
  }
  const globals = { URL, Response, process: { env: { VERCEL_DEPLOYMENT_ID: 'dpl_collector456' } } }
  const route = load('src/app/api/errors/route.ts', { ...imports, '@/lib/error-telemetry': load('src/lib/error-telemetry.ts', {}, [], globals) }, [], globals)
  const request = (body, origin = 'https://app.test') => ({ url: 'https://app.test/api/errors', headers: new Headers({ origin }), text: async () => JSON.stringify(body) })
  assert.equal((await route.POST(request(report))).status, 204)
  assert.equal(captured[0], 'record_browser_error')
  assert.equal(captured[1].p_actor, user.id)
  assert.equal(captured[1].p_diagnostic.collectorDeploymentId, 'dpl_collector456')
  assert.equal(captured[1].p_diagnostic.pageId, report.diagnostics.pageId)
  assert.equal((await route.POST(request({ ...report, diagnostics: { ...report.diagnostics, request: { ...report.diagnostics.request, url: 'secret' } } }))).status, 400)
  const recoveryRoute = load('src/app/api/errors/recovery/route.ts', imports, [], globals)
  const event = { kind: 'recovery', reference: report.reference, timestamp: new Date().toISOString(), pageId: report.diagnostics.pageId, eventId: require('node:crypto').randomUUID(), attemptId: require('node:crypto').randomUUID(), method: 'retry', outcome: 'started' }
  assert.equal((await recoveryRoute.POST(request(event, 'https://attacker.test'))).status, 403)
  assert.equal((await recoveryRoute.POST(request({ ...event, actor: 'forged' }))).status, 400)
  assert.equal((await recoveryRoute.POST(request(event))).status, 204)
  assert.equal(captured[0], 'record_error_recovery')
  assert.equal(captured[1].p_actor, 'verified-user')
  user = null
  assert.equal((await recoveryRoute.POST(request(event))).status, 401)
})
