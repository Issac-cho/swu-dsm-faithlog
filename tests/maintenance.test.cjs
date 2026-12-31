/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, actionErrors } = require('./helpers/action-errors.cjs')
const env = mode => ({ env: mode === undefined ? {} : { MAINTENANCE_MODE: mode } })
const config = load('src/lib/maintenance.ts', {}, [], { process: env() })
const message = config.maintenanceMessage
function guard(mode) {
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env(mode) })
  return load('src/lib/maintenance-server.ts', { './maintenance': settings }, [], { AbortSignal })
}
function client(mode, operator = false, user = 'operator', error = null, verifier = false) {
  return { rpc: () => ({ abortSignal: async () => ({ data: { mode, operator, verifier, user_id: user }, error }) }), auth: { getUser: async () => ({ data: { user: { id: user } }, error: null }) } }
}

test('designated test accounts enter verify without receiving system operator privileges', async () => {
  for (const id of ['test-admin', 'test-member']) {
    const db = client('verify', false, id, null, true)
    const access = await guard('verify').maintenanceAccess(db)
    assert.equal(access.allowed, true)
    assert.equal(access.operator, null)
    assert.equal(access.verifier, id)
    assert.equal((await guard('locked').maintenanceAccess(db)).allowed, false)
    assert.equal((await guard('verify').maintenanceAccess(client('locked', false, id, null, true))).allowed, false)
    db.auth.getUser = async () => ({ data: { user: { id: 'forged' } } })
    assert.equal((await guard('verify').maintenanceAccess(db)).allowed, false)
  }
})

test('designated member login passes the guard before device changes, without operator promotion', async () => {
  const calls = []
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env('verify') })
  const db = client('verify', false, 'test-member', null, true)
  db.auth.signInWithPassword = async () => { calls.push('signin'); return {} }
  const auth = load('src/app/auth/actions.ts', {
    '@/lib/action-errors': actionErrors, '@/lib/maintenance': settings, '@/lib/maintenance-server': guard('verify'),
    '@/utils/supabase/server': { createClient: async () => db },
    '@/lib/notifications-server': { detachPushDevice: async () => calls.push('detach') },
    'next/cache': { revalidatePath: () => calls.push('revalidate') },
    'next/navigation': { redirect: url => calls.push(url) },
  })
  const form = new FormData(); form.set('email', 'fixture@example.test'); form.set('password', 'fixture')
  await auth.login(form)
  assert.deepEqual(calls, ['signin', 'detach', 'revalidate', '/app/dashboard'])
})

test('watcher retains admitted test users in verify and still redirects everyone in locked', async () => {
  for (const [mode, verifyAllowed, redirected] of [['verify', true, false], ['verify', false, true], ['locked', true, true], ['off', false, false]]) {
    const destinations = []
    const watcher = load('src/components/MaintenanceWatcher.tsx', {
      react: { useEffect: callback => callback() }, 'next/navigation': { usePathname: () => '/app/checklist' },
    }, [], { AbortSignal, setInterval: () => 1, clearInterval() {},
      document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
      window: { location: { replace: url => destinations.push(url) }, addEventListener() {}, removeEventListener() {} },
      fetch: async () => ({ ok: true, json: async () => ({ mode }) }),
    })
    watcher.default({ verifyAllowed })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(destinations.length, redirected ? 1 : 0)
  }
})

test('mode parser defaults off, fails closed, validates timezone and never auto releases', () => {
  assert.equal(config.maintenanceConfig({}).mode, 'off')
  for (const value of ['', 'true', 'VERIFY', 'on', 'garbage']) assert.equal(config.maintenanceConfig({ MAINTENANCE_MODE: value }).mode, 'locked')
  const state = config.maintenanceConfig({ MAINTENANCE_MODE: 'verify', MAINTENANCE_START_AT: '2020-01-01T01:00:00', MAINTENANCE_END_AT: '2020-01-01T04:00:00+09:00' })
  assert.equal(state.start, null)
  assert.equal(state.end, '2019-12-31T19:00:00.000Z')
  assert.equal(state.mode, 'verify')
})

test('access is fail closed for mismatch, inactive/non-operator, Auth and DB outages', async () => {
  let calls = 0
  assert.equal((await guard('locked').maintenanceAccess({ rpc() { calls++; throw Error() } })).allowed, false)
  assert.equal(calls, 0)
  for (const mode of ['off', 'verify']) {
    assert.equal((await guard(mode).maintenanceAccess(client('locked', true))).allowed, false)
    assert.equal((await guard(mode).maintenanceAccess({ rpc: () => ({ abortSignal: async () => { throw Error('offline') } }) })).allowed, false)
  }
  assert.equal((await guard('verify').maintenanceAccess(client('verify', false))).allowed, false)
  const invalidAuth = client('verify', true)
  invalidAuth.auth.getUser = async () => ({ data: { user: null }, error: { message: 'unavailable' } })
  assert.equal((await guard('verify').maintenanceAccess(invalidAuth)).allowed, false)
  const mismatchUser = client('verify', true)
  mismatchUser.auth.getUser = async () => ({ data: { user: { id: 'different' } } })
  assert.equal((await guard('verify').maintenanceAccess(mismatchUser)).allowed, false)
  assert.equal((await guard('verify').maintenanceAccess(client('verify', true))).operator, 'operator')
  assert.equal((await guard('off').maintenanceAccess(client('off'))).allowed, true)
  assert.equal((await guard('off').maintenanceAccess(client(null, false, null, { code: 'PGRST202' }))).allowed, true)
  assert.equal((await guard('verify').maintenanceAccess(client(null, false, null, { code: 'PGRST202' }))).allowed, false)
})

test('scheduled jobs authenticate and skip all work in both active modes and mismatch', async () => {
  for (const mode of ['locked', 'verify', 'off']) {
    let created = 0
    const settings = load('src/lib/maintenance.ts', {}, [], { process: env(mode) })
    const api = load('src/lib/maintenance-job.ts', {
      'node:crypto': require('node:crypto'), './maintenance': settings,
      './maintenance-server': guard(mode), '@/utils/supabase/server': { createClient: async () => { created++; return client('locked') } },
    }, [], { process: { env: { CRON_SECRET: 'secret' } }, Response })
    assert.equal((await api.maintenanceJobResponse(new Request('http://local', { headers: { authorization: 'Bearer é' } }))).status, 401)
    const response = await api.maintenanceJobResponse(new Request('http://local', { headers: { authorization: 'Bearer secret' } }))
    assert.equal((await response.json()).reason, 'maintenance')
    assert.equal(created, mode === 'off' ? 1 : 0)
  }
})

test('all four cron entry points return maintenance before starting any worker', async () => {
  for (const path of ['notifications', 'errors', 'error-alerts', 'operator-contact']) {
    let work = 0
    const api = load(`src/app/api/cron/${path}/route.ts`, {
      '@/lib/action-errors': actionErrors,
      '@/lib/maintenance-job': { maintenanceJobResponse: async () => Response.json({ skipped: true }) },
      'node:crypto': require('node:crypto'), '@/lib/notifications-server': { notificationAdmin() { work++; throw Error() } },
      '@/lib/notifications': {}, '@/lib/error-alerts-server': { runErrorAlerts() { work++; throw Error() } },
      '@/lib/error-store': { errorStoreRpc() { work++; throw Error() } },
    }, [], { Response })
    assert.equal((await (await api.GET(new Request('http://local'))).json()).skipped, true)
    assert.equal(work, 0)
  }
})

test('ordinary valid login cleans the local session before any device change or redirect', async () => {
  const calls = []
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env('verify') })
  const db = client('verify', false, 'ordinary')
  db.auth.signInWithPassword = async () => { calls.push('signin'); return {} }
  const auth = load('src/app/auth/actions.ts', {
    '@/lib/action-errors': actionErrors,
    '@/lib/maintenance': settings, '@/lib/maintenance-server': guard('verify'),
    '@/utils/supabase/server': { createClient: async () => db },
    '@/lib/notifications-server': { detachPushDevice: async () => calls.push('detach') },
    'next/cache': { revalidatePath: () => calls.push('revalidate') },
    'next/navigation': { redirect: () => calls.push('redirect') },
    'next/headers': { cookies: async () => ({ getAll: () => [{ name: 'sb-test-auth-token.0' }, { name: 'unrelated' }], delete: name => calls.push(name) }) },
  })
  const form = new FormData(); form.set('email', 'test@example.test'); form.set('password', 'not-real')
  const result = await auth.login(form)
  assert.equal(result.error, message)
  assert.deepEqual(calls, ['signin', 'sb-test-auth-token.0'])
})

test('maintenance failures are safe action errors and diagnostics make no network calls', async () => {
  assert.equal(actionErrors.actionFailure('save', config.maintenanceError()).error, message)
  assert.equal(actionErrors.actionFailure('save', { code: 'P0001', message }).reference, undefined)
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env('locked') })
  const store = load('src/lib/error-store.ts', { './maintenance': settings }, [], { process: env('locked'), fetch() { throw Error('must not fetch') } })
  assert.equal((await store.errorStoreRpc('record_app_error', {})).reason, 'maintenance')
})

test('locked server factory and middleware never initialize Auth, including old cookie requests', async () => {
  let initialized = 0
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env('locked') })
  const factory = load('src/utils/supabase/server.ts', {
    '@supabase/ssr': { createServerClient() { initialized++; throw Error('Auth must stay untouched') } },
    '@/lib/maintenance': settings, '@/lib/maintenance-server': guard('locked'),
    'next/headers': { cookies: async () => { initialized++; throw Error('No cookies needed') } },
  })
  await assert.rejects(factory.createClient(), error => error.code === 'APP_MAINTENANCE')
  const NextResponse = {
    next: options => ({ ...options, cookies: { getAll: () => [] } }),
    redirect: (url, status) => ({ url: String(url), status }),
    json: (body, options) => ({ body, ...options }),
  }
  const middleware = load('src/utils/supabase/middleware.ts', {
    '@supabase/ssr': { createServerClient() { initialized++; throw Error('No Auth') } },
    'next/server': { NextResponse }, '@/lib/auth-server': {},
    '@/lib/maintenance': settings, '@/lib/maintenance-server': guard('locked'),
  }, [], { URL, process: env('locked') })
  for (const path of ['/app/dashboard', '/api/analytics', '/maintenance', '/api/maintenance', '/maintenance/login']) {
    const result = await middleware.updateSession({ url: 'http://local' + path, nextUrl: { pathname: path }, cookies: { getAll: () => [{ name: 'sb-test-auth-token.0', value: 'old' }] } })
    if (path === '/api/analytics' || path === '/maintenance') assert.equal(result.status, 503)
    if (path === '/app/dashboard') assert.equal(result.status, 303)
  }
  assert.equal(initialized, 0)
})

test('server factory waits for a request before locked denial so prerendering never throws maintenance errors', async () => {
  const prerenderStop = new Error('request boundary')
  const settings = load('src/lib/maintenance.ts', {}, [], { process: env('locked') })
  let backend = 0
  const factory = load('src/utils/supabase/server.ts', {
    '@supabase/ssr': { createServerClient() { backend++; throw Error('No Auth during build') } },
    'next/server': { connection: async () => { throw prerenderStop } },
    'next/headers': { cookies: async () => { backend++; throw Error('No cookies during build') } },
    '@/lib/maintenance': settings, '@/lib/maintenance-server': guard('locked'),
  })
  await assert.rejects(factory.createClient(), error => error === prerenderStop)
  assert.equal(backend, 0)
})

test('service-role writes receive only server-verified operator identity and locked push never sends', async () => {
  for (const [mode, operator, verifier] of [['locked', true, false], ['verify', true, false], ['verify', false, true]]) {
    const user = operator ? 'operator' : 'test-member'
    let options, sent = 0, fetched = 0, header
    const settings = load('src/lib/maintenance.ts', {}, [], { process: env(mode) })
    const server = load('src/lib/notifications-server.ts', {
      '@supabase/supabase-js': { createClient: (_url, _key, config) => { options = config; return {} } },
      'node:crypto': require('node:crypto'), 'web-push': { sendNotification: async () => sent++ },
      './notifications': { validPushSubscription: () => true }, './server-errors': {},
      '@/utils/supabase/server': { createClient: async () => client('verify', operator, user, null, verifier) },
      './maintenance-server': guard(mode), './maintenance': settings,
    }, [], { Headers, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'http://local', SUPABASE_SERVICE_ROLE_KEY: 'fixture' } }, fetch: async (_input, init) => { fetched++; header = init.headers.get('x-maintenance-operator'); return new Response('{}') } })
    server.notificationAdmin()
    if (mode === 'locked') {
      await assert.rejects(options.global.fetch('http://local', {}), error => error.code === 'APP_MAINTENANCE')
      await assert.rejects(server.sendPush({}, {}, 60), error => error.code === 'APP_MAINTENANCE')
      assert.equal(fetched, 0); assert.equal(sent, 0)
    } else {
      await options.global.fetch('http://local', { headers: { 'x-maintenance-operator': 'forged' } })
      assert.equal(header, user)
    }
  }
})
