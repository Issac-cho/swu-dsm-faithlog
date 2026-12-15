/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file, imports = {}, globals = {}) {
  const context = { exports: {}, Intl, crypto: require('node:crypto'), ...globals, require(name) {
    if (name === 'server-only') return {}
    if (name === 'react/jsx-runtime') return require(name)
    if (name in imports) return imports[name]
    throw Error(`Unexpected import ${name}`)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, context)
  return context.exports
}
const model = load('src/lib/community-closure.ts')
const community = '10000000-0000-4000-8000-000000000001'
const request = '20000000-0000-4000-8000-000000000001'

test('closure rollout is opt-in and enabled status/admission failures never become active access', async () => {
  const env = {}
  let calls = 0, result = { data: null, error: null }
  const db = { rpc: async () => { calls++; return result } }
  const server = load('src/lib/community-closure-server.ts', { './server-errors': { checkServerRead(_, error) { if (error) throw Error('read unavailable') } } }, { process: { env } })
  assert.equal(await server.closureStatus(db, community), null)
  assert.equal(await server.closureAdmission(db), null)
  assert.equal(calls, 0)
  env.COMMUNITY_CLOSURE_ENABLED = 'true'
  await assert.rejects(server.closureStatus(db, community), /read unavailable/)
  await assert.rejects(server.closureAdmission(db), /read unavailable/)
  result = { data: { blocked: true, membershipId: null }, error: null }
  assert.equal((await server.closureAdmission(db)).blocked, true)
  result = { data: null, error: { code: '08006' } }
  await assert.rejects(server.closureStatus(db, community), /read unavailable/)
})

test('lifecycle actions authenticate, use session RPCs and refresh only after success without retry', async () => {
  const calls = [], refreshed = []
  let enabled = true, user = null, denied = false
  const action = load('src/app/app/community/closure/actions.ts', {
    '@/lib/community-closure-server': { closureEnabled: () => enabled },
    '@/lib/action-errors': { expectedActionError: error => ({ error }), actionFailure: () => ({ error: 'safe failure' }) },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc: async (fn, args) => { calls.push({ fn, args }); return { error: denied ? { message: 'private SQL' } : null } } }) },
    'next/cache': { revalidatePath: path => refreshed.push(path) },
  })
  assert.ok((await action.changeClosure(community, 'schedule', request, 'Alpha', true)).error)
  assert.equal(calls.length, 0)
  user = { id: 'session' }; denied = true
  assert.equal((await action.changeClosure(community, 'schedule', request, 'Alpha', true)).error, 'safe failure')
  assert.equal(calls.length, 1); assert.equal(refreshed.length, 0)
  denied = false
  await action.changeClosure(community, 'cancel', request)
  assert.equal(calls.at(-1).fn, 'cancel_community_closure')
  assert.equal(calls.at(-1).args.p_request, request)
  assert.equal(refreshed.length, 1)
  enabled = false
  assert.ok((await action.changeClosure(community, 'retry', request)).error)
  assert.equal(calls.length, 2)
})

test('closure controls show scope and cancellation only before the server deadline', () => {
  const { renderToStaticMarkup } = require('react-dom/server')
  const React = require('react')
  const Controls = load('src/components/CommunityClosureControls.tsx', {
    react: React, 'next/navigation': { useRouter: () => ({ refresh() {} }) },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/lib/community-closure': model, '@/app/app/community/closure/actions': { changeClosure() { throw Error('render must not mutate') } },
  }).default
  const base = { state: 'active', dueAt: null, requestId: null, name: 'Alpha', canManage: true, members: 2, expired: false, ready: true, attempts: 0, reference: null }
  const html = status => renderToStaticMarkup(React.createElement(Controls, { community, status }))
  assert.match(html(base), /로그인 계정/)
  assert.match(html(base), /disabled=""/)
  assert.doesNotMatch(html({ ...base, canManage: false }), /폐쇄 예약하기/)
  assert.match(html({ ...base, state: 'scheduled', requestId: request, dueAt: '2026-12-22T08:00:00Z' }), /폐쇄 예약 취소/)
  assert.doesNotMatch(html({ ...base, state: 'scheduled', expired: true, requestId: request, dueAt: '2026-12-22T08:00:00Z' }), /폐쇄 예약 취소/)
})

test('only active/cancelled statuses release the UI write fence and dates use Korean time', () => {
  for (const state of ['scheduled', 'deleting', 'failed', 'deleted']) assert.equal(model.closureFrozen({ state }), true)
  for (const state of ['active', 'cancelled']) assert.equal(model.closureFrozen({ state }), false)
  assert.match(model.closureTime('2026-12-15T08:00:00Z'), /17:00/)
})

test('status polling authenticates and never turns an unavailable read into active membership', async () => {
  let user = null, unavailable = false
  const api = load('src/app/api/community-closure/route.ts', {
    '@/lib/auth-server': { readAuthUser: async () => user },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) },
    '@/lib/community-closure-server': { closureEnabled: () => true, closureAdmission: async () => { if (unavailable) throw Error('private DB'); return { membershipId: null, blocked: true } } },
    '@/lib/community-closure': model,
    '@/lib/server-errors': { checkServerRead(_, error) { if (error) throw error } },
    '@/lib/action-errors': { actionFailure: () => ({ error: 'safe unavailable' }) },
  }, { Response })
  assert.equal((await api.GET()).status, 401)
  user = { id: 'session' }
  const blocked = await api.GET()
  assert.match(blocked.headers.get('cache-control'), /no-store/)
  assert.equal((await blocked.json()).fingerprint, model.closureFingerprint(null, true, null))
  unavailable = true
  const response = await api.GET()
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.equal(body.fingerprint, undefined)
  assert.doesNotMatch(JSON.stringify(body), /private DB/)
})

test('read-only watcher preserves its fence on failed polling and refreshes only for a changed fingerprint', async () => {
  const effects = [], requests = []
  let tick, refreshes = 0, response = { ok: false }
  const Boundary = load('src/components/CommunityClosureBoundary.tsx', {
    react: { useEffect: effect => effects.push(effect), useRef: () => ({ current: null }) },
    'next/navigation': { usePathname: () => '/app/dashboard', useRouter: () => ({ refresh() { refreshes++ } }) },
    'next/link': { default: 'a' }, '@/lib/community-closure': model,
  }, { AbortController, document: { visibilityState: 'visible' }, setInterval: callback => { tick = callback; return 1 }, clearInterval() {}, setTimeout: () => 2, clearTimeout() {}, fetch: async (url, options) => { requests.push({ url, options }); return response } }).default
  Boundary({ status: { state: 'scheduled', dueAt: '2026-12-22T08:00:00Z', expired: false }, blocked: false, community, children: null })
  const cleanup = effects[0]()
  await tick()
  assert.equal(refreshes, 0)
  response = { ok: true, json: async () => ({ fingerprint: 'changed' }) }
  await tick()
  assert.equal(refreshes, 1)
  assert.equal(requests[0].url, '/api/community-closure')
  assert.equal(requests[0].options.cache, 'no-store')
  cleanup()
})
