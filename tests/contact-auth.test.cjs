/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, actionErrorsWithLogs } = require('./helpers/action-errors.cjs')
const { AuthSessionMissingError, AuthApiError } = require('@supabase/supabase-js')
const id = '10000000-0000-4000-8000-000000000001'

function setup(authError, options = {}) {
  const logs = [], queries = [], mutations = [], refreshed = []
  let authCalls = 0
  const query = new Proxy({}, { get: (_, key) => key === 'then'
    ? (resolve, reject) => Promise.resolve(options.readResult || { data: [], error: null }).then(resolve, reject)
    : () => query })
  const db = {
    auth: { getUser: async () => { authCalls++; if (options.authThrow) throw options.authThrow; if (options.waitAuth) await options.waitAuth; return { data: { user: options.user || null }, error: authError } } },
    from: name => { queries.push(name); return query },
    rpc: async (name, args) => { mutations.push([name, args]); if (options.mutationThrow) throw options.mutationThrow; return options.mutationResult || { data: null, error: null } },
  }
  const errors = actionErrorsWithLogs(logs)
  const contact = load('src/lib/contact-action.ts', {
    '@/utils/supabase/server': { createClient: async () => db }, './action-errors': errors,
    'next/headers': { cookies: async () => ({ getAll: () => options.cookies || [] }) },
  })
  const actions = load('src/app/app/contact/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => db },
    '@/lib/action-errors': errors,
    '@/lib/contact-action': contact,
    '@/lib/operator-contact': load('src/lib/operator-contact.ts'),
    '@/lib/notification-items': { validUuid: () => true },
    'next/cache': { revalidatePath(path) { refreshed.push(path); if (options.cacheThrow) throw options.cacheThrow } },
  })
  return { actions, logs, queries, mutations, refreshed, authCalls: () => authCalls }
}

test('contactPosts with SDK missing session is authentication warning before any DB operation', async () => {
  const { actions, logs, queries } = setup(new AuthSessionMissingError())
  const result = await actions.contactPosts(0)
  assert.equal(result.code, 'authentication')
  assert.equal(logs[0].severity, 'warning')
  assert.equal(queries.length, 0)
  assert.equal(logs[0].errorName, 'AuthSessionMissingError')
  assert.equal(logs[0].context.stage, 'auth.getUser')
  assert.equal(logs[0].context.statusOrigin, 'sdk')
  assert.equal(logs[0].context.mutationAttempted, false)
  assert.equal(logs[0].context.mutationOutcome, 'not_started')
  assert.equal(logs[0].context.requiresReauthentication, true)
  assert.equal(logs[0].reference, result.reference)
})

test('real installed SSR SDK creates missing-session 400 locally without an Auth HTTP response', async () => {
  const { createServerClient } = require('@supabase/ssr')
  for (const cookies of [[], [{ name: 'sb-fixture-auth-token', value: 'malformed-cookie' }]]) {
    let fetches = 0
    const client = createServerClient('https://fixture.supabase.co', 'fixture-public-key', {
      cookies: { getAll: () => cookies, setAll() {} },
      global: { fetch: async () => { fetches++; throw Error('Unexpected network access') } },
    })
    const { error } = await client.auth.getUser()
    assert.equal(error.name, 'AuthSessionMissingError')
    assert.equal(error.status, 400)
    assert.equal(error.code, undefined)
    assert.equal(fetches, 0)
  }
})

test('installed SSR SDK refreshes an expired fixture session and writes cookies before getUser completes (mock HTTP)', async () => {
  const { createServerClient } = require('@supabase/ssr')
  const exp = Math.floor(Date.now() / 1000)
  const token = expires => [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'), Buffer.from(JSON.stringify({ exp: expires, sub: id })).toString('base64url'), 'fixture-signature'].join('.')
  const user = { id, email: 'fixture@example.test' }
  const jar = new Map([['sb-fixture-auth-token', 'base64-' + Buffer.from(JSON.stringify({ access_token: token(exp - 60), refresh_token: 'fixture-refresh', expires_at: exp - 60, expires_in: 3600, token_type: 'bearer', user })).toString('base64url')]])
  const requests = [], writes = []
  const client = createServerClient('https://fixture.supabase.co', 'fixture-public-key', {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies, headers) => { writes.push(headers); cookies.forEach(cookie => jar.set(cookie.name, cookie.value)) },
    },
    global: { fetch: async (url) => {
      requests.push(String(url))
      const body = String(url).includes('/token')
        ? { access_token: token(exp + 3600), refresh_token: 'fixture-rotated', expires_in: 3600, token_type: 'bearer', user }
        : user
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
    } },
  })
  const result = await client.auth.getUser()
  assert.equal(result.error, null)
  assert.equal(result.data.user.id, id)
  assert.equal(requests.filter(url => url.includes('/token?grant_type=refresh_token')).length, 1)
  assert.equal(requests.filter(url => url.endsWith('/user')).length, 1)
  assert.ok(writes.length > 0)
  assert.match(writes[0]['Cache-Control'], /private.*no-store/)
  assert.ok(!jar.get('sb-fixture-auth-token').includes('fixture-refresh'))
})

test('middleware forwards refreshed cookies to request and response, preserves chunks and blocks caching', async () => {
  const { NextResponse, NextRequest } = require('next/server')
  let adapter
  const headers = { 'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0', Expires: '0', Pragma: 'no-cache' }
  const middleware = load('src/utils/supabase/middleware.ts', {
    '@supabase/ssr': { createServerClient: (_url, _key, options) => { adapter = options.cookies; return {} } },
    'next/server': { NextResponse },
    '@/lib/auth-server': { readAuthUser: async () => {
      assert.equal(adapter.getAll().find(cookie => cookie.name === 'sb-fixture-auth-token.0').value, 'rotated-first')
      adapter.setAll([{ name: 'sb-fixture-auth-token.1', value: 'rotated-second', options: { path: '/', httpOnly: true } }], headers)
    } },
    '@/lib/maintenance': { maintenanceConfig: () => ({ mode: 'off' }) },
    '@/lib/maintenance-server': { maintenanceAccess: async () => {
      adapter.setAll([{ name: 'sb-fixture-auth-token.0', value: 'rotated-first', options: { path: '/', httpOnly: true } }], headers)
      return { allowed: true }
    } },
  }, [], { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-key' } } })
  const request = new NextRequest('https://app.test/app/contact', { headers: { cookie: 'sb-fixture-auth-token.0=old' } })
  const response = await middleware.updateSession(request)
  assert.equal(request.cookies.get('sb-fixture-auth-token.0').value, 'rotated-first')
  assert.equal(response.cookies.get('sb-fixture-auth-token.0').value, 'rotated-first')
  assert.equal(response.cookies.get('sb-fixture-auth-token.1').httpOnly, true)
  assert.equal(response.headers.get('Cache-Control'), headers['Cache-Control'])
  assert.equal(response.headers.get('Expires'), '0')
})

test('terminal and thrown session failures block every contact action; cookies are presence only', async () => {
  for (const error of [new AuthSessionMissingError(), new AuthApiError('private-token', 400, 'refresh_token_not_found'), new AuthApiError('private-token', 401, 'session_expired')]) {
    const api = setup(error, { cookies: [{ name: 'sb-fixture-auth-token.0', value: 'secret-token' }] })
    const results = await Promise.all([
      api.actions.contactPosts(0), api.actions.contactPost(id), api.actions.inquiryList(0, true),
      api.actions.savePost(id, 'notice', 'private-title', 'private-body', 'draft'),
      api.actions.deleteDraft(id), api.actions.submitInquiry(id, 'private-title', 'private-body'),
    ])
    assert.ok(results.every(r => r.code === 'authentication'))
    assert.equal(api.queries.length + api.mutations.length, 0)
    assert.ok(api.logs.every(log => log.context.hasSessionCookie === true))
    assert.doesNotMatch(JSON.stringify(api.logs), /secret-token|private-token|private-title|private-body|sb-fixture/)
  }
  const thrown = setup(null, { authThrow: new AuthSessionMissingError() })
  assert.equal((await thrown.actions.contactPosts(0)).code, 'authentication')
  const absent = setup(null)
  assert.equal((await absent.actions.contactPosts(0)).code, 'authentication')
})

test('Auth outage, rate limit and unknown 400 stay distinct from signed-out states', async () => {
  for (const [error, category] of [
    [new AuthApiError('private', 503, 'unexpected_failure'), 'temporary'],
    [new AuthApiError('private', 429, 'over_request_rate_limit'), 'temporary'],
    [new AuthApiError('private', 400, 'unknown_failure'), 'unexpected'],
  ]) {
    const api = setup(error)
    const result = await api.actions.contactPosts(0)
    assert.equal(result.code, category)
    assert.match(result.error, /다시 조회/)
    assert.doesNotMatch(result.error, /입력은 유지|다시 로그인/)
    assert.equal(api.logs[0].context.requiresReauthentication, false)
    assert.equal(api.logs[0].context.statusOrigin, 'upstream')
    assert.equal(api.queries.length, 0)
  }
})

test('DB errors and post-commit cache failures have accurate stages and outcomes', async () => {
  const read = setup(null, { user: { id }, readResult: { error: { code: '42501', message: 'private table' } } })
  assert.equal((await read.actions.contactPosts(0)).code, 'configuration')
  assert.equal(read.logs[0].context.stage, 'db.read')
  assert.equal(read.logs[0].context.errorSource, 'supabase.db')
  const cache = setup(null, { user: { id }, cacheThrow: Error('private-cache-error') })
  const result = await cache.actions.savePost(id, 'notice', 'private-title', 'private-body', 'published')
  assert.match(result.error, /저장은 완료.*화면 갱신/)
  assert.equal(cache.mutations.length, 1)
  assert.equal(cache.logs[0].context.stage, 'cache.revalidate')
  assert.equal(cache.logs[0].context.mutationOutcome, 'succeeded')
  assert.equal(cache.logs[0].context.retryPolicy, 'check_state')
  const lost = setup(null, { user: { id }, mutationThrow: new TypeError('fetch failed') })
  assert.equal((await lost.actions.deleteDraft(id)).code, 'temporary')
  assert.equal(lost.mutations.length, 1)
  assert.equal(lost.refreshed.length, 0)
  assert.equal(lost.logs[0].context.mutationOutcome, 'unknown')
  assert.doesNotMatch(JSON.stringify(cache.logs), /private-cache-error|private-title|private-body/)
})

test('concurrent verified requests use separate state and do not duplicate authentication per action', async () => {
  let complete
  const waitAuth = new Promise(resolve => { complete = resolve })
  const signedIn = setup(null, { user: { id }, waitAuth })
  const signedOut = setup(new AuthSessionMissingError())
  const pendingSave = signedIn.actions.savePost(id, 'notice', 'title', 'body', 'draft')
  const missing = await signedOut.actions.deleteDraft(id)
  assert.equal(missing.code, 'authentication')
  assert.equal(signedIn.mutations.length, 0)
  complete()
  assert.equal((await pendingSave).success, true)
  assert.equal(signedIn.authCalls(), 1)
  assert.equal(signedOut.authCalls(), 1)
  assert.equal(signedOut.mutations.length, 0)
  assert.equal(signedIn.mutations[0][1].p_id, id)
  const denied = setup(null, { user: { id }, readResult: { data: null, error: null } })
  assert.equal((await denied.actions.contactPosts(0, true)).code, 'forbidden')
  assert.deepEqual(denied.queries, ['system_operators'])
  const rpcDenied = setup(null, { user: { id }, mutationResult: { error: { code: 'P0001', message: '운영자 권한이 필요합니다.' } } })
  assert.equal((await rpcDenied.actions.savePost(id, 'notice', 'title', 'body', 'draft')).code, 'forbidden')
})
