/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction, errorRecord } = require('./helpers/action-errors.cjs')

function load(file, imports = {}, logs = []) {
  const context = { exports: {}, Error, crypto: require('node:crypto').webcrypto, console: { error: value => logs.push(JSON.parse(value)) }, require: name => {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === 'server-only') return {}
    if (name in imports) return imports[name]
    if (name === './error-record' || name === '@/lib/error-record') return errorRecord
    if (name === './error-telemetry') return require('./helpers/action-errors.cjs').load('src/lib/error-telemetry.ts')
    if (name === '@/components/RecoveryPageMarker') return { default: () => null }
    if (name === 'next/server') return { after() {} }
    if (name === './error-store' || name === '@/lib/error-store') return { persistErrorRecord: async () => true }
    if (name === '@/lib/client-errors') return require('./helpers/action-errors.cjs').load('src/lib/client-errors.ts')
    if (name === '@/lib/page-recovery') return require('./helpers/action-errors.cjs').load('src/lib/page-recovery.ts')
    if (name === 'react') return require(name)
    throw new Error(`Unexpected import: ${name}`)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}

test('read failures classify causes, redact private diagnostics and expose only a reference', () => {
  const logs = []
  const errors = load('src/lib/server-errors.ts', {}, logs)
  for (const [code, kind] of [['42P01', 'configuration'], ['42501', 'configuration'], ['08006', 'temporary'], ['PGRST003', 'temporary'], ['unknown', 'unexpected']]) {
    let caught
    try { errors.failServerRead('community.modules.read', { code, message: 'private prayer text', details: 'token=secret', hint: 'person@example.com' }) } catch (error) { caught = error }
    assert.match(caught.digest, new RegExp(`^FL-${kind}-`))
    assert.equal(logs.at(-1).reference, caught.digest)
    assert.equal(logs.at(-1).code, code)
    assert.doesNotMatch(JSON.stringify(logs.at(-1)), /private prayer|token=secret|person@example/)
    assert.doesNotMatch(caught.message, /private prayer/)
  }
  const id = errors.logServerFailure('query', { code: '42P01', message: 'relation "private-input" does not exist' })
  assert.match(logs.at(-1).message, /relation \[redacted\] does not exist/)
  errors.logServerFailure('request.render', {}, id, '/app/dashboard')
  assert.equal(logs.at(-1).reference, id)
})

test('auth absence and expired sessions differ from returned and thrown service failures', async () => {
  const logs = []
  const errors = load('src/lib/server-errors.ts', {}, logs)
  const { readAuthUser } = load('src/lib/auth-server.ts', { './server-errors': errors })
  const client = (error, user = null) => ({ auth: { getUser: async () => ({ data: { user }, error }) } })
  assert.equal(await readAuthUser(client({ name: 'AuthSessionMissingError' })), null)
  assert.equal(await readAuthUser(client({ code: 'refresh_token_not_found' })), null)
  assert.equal((await readAuthUser(client(null, { id: 'user' }))).id, 'user')
  await assert.rejects(readAuthUser(client({ name: 'AuthRetryableFetchError', message: 'fetch failed', status: 503 })), error => error.digest.startsWith('FL-temporary-'))
  await assert.rejects(readAuthUser({ auth: { getUser: async () => { throw new Error('fetch failed') } } }), error => error.digest.startsWith('FL-temporary-'))
  assert.equal(logs.length, 2)
})

test('missing dashboard layout uses defaults; failed or invalid configuration never does', async () => {
  const errors = load('src/lib/server-errors.ts')
  let result = { data: null, error: null }
  const query = new Proxy({}, { get: (_, key) => key === 'then' ? (resolve) => Promise.resolve(result).then(resolve) : () => query })
  const { getDashboardLayout } = load('src/lib/dashboard-layout-server.ts', {
    './server-errors': errors,
    './dashboard-layout': { defaultDashboardLayout: () => ['default'], isDashboardLayout: value => Array.isArray(value) },
  })
  assert.equal((await getDashboardLayout({ from: () => query }, 'community'))[0], 'default')
  result = { data: null, error: { code: '42P01' } }
  await assert.rejects(getDashboardLayout({ from: () => query }, 'community'), error => error.digest.startsWith('FL-configuration-'))
  result = { data: { cards: 'invalid' }, error: null }
  await assert.rejects(getDashboardLayout({ from: () => query }, 'community'), error => error.digest.startsWith('FL-configuration-'))
})

test('community context redirects only for real absence, never for a failed membership read', async () => {
  const errors = load('src/lib/server-errors.ts')
  let result = { data: null, error: null }
  const query = new Proxy({}, { get: (_, key) => key === 'then' ? resolve => Promise.resolve(result).then(resolve) : () => query })
  const client = { from: () => query }
  const context = load('src/lib/community-modules-server.ts', {
    react: { cache: fn => fn },
    'next/navigation': { redirect: path => { throw new Error(`redirect:${path}`) } },
    '@/utils/supabase/server': { createClient: async () => client },
    './auth-server': { readAuthUser: async () => ({ id: 'member' }) },
    './community-closure-server': { closureAdmission: async () => null },
    './server-errors': errors, './community-modules': {},
  })
  await assert.rejects(context.getCommunityContext(), /redirect:\/app\/community\/join/)
  result = { data: null, error: { code: '08006' } }
  await assert.rejects(context.getCommunityContext(), error => error.digest.startsWith('FL-temporary-'))
  await assert.rejects(context.getCommunityModules(client, 'community'), error => error.digest.startsWith('FL-temporary-'))
})

test('request hook logs digest and route template without request headers or query strings', async () => {
  const logs = []
  const errors = load('src/lib/server-errors.ts', {}, logs)
  const { onRequestError } = load('src/instrumentation.ts', { '@/lib/server-errors': errors }, logs)
  await onRequestError({ digest: '12345', message: 'private memo' }, { path: '/app?token=secret', headers: { cookie: 'secret' } }, { routeType: 'render', routePath: '/app/dashboard' })
  assert.equal(logs[0].digest, '12345')
  assert.match(logs[0].reference, /^FL-unexpected-/)
  assert.equal(logs[0].route, '/app/dashboard')
  assert.doesNotMatch(JSON.stringify(logs), /private memo|secret/)
})

test('weekly read failure renders local recovery without showing zero progress or reward controls', async () => {
  const logs = []
  const errors = load('src/lib/server-errors.ts', {}, logs)
  const query = new Proxy({}, { get: (_, key) => key === 'then' ? resolve => Promise.resolve({ data: null, error: { code: '08006' } }).then(resolve) : () => query })
  const react = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const card = load('src/app/app/dashboard/WeeklyProgressCard.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/lib/server-errors': errors,
    '@/components/ReadFailureCard': { default: ({ reference }) => react.createElement('section', null, '조회 실패 ', reference) },
    '@/utils/supabase/server': { createClient: async () => ({ from: () => query }) },
    '@/components/ui/card': {}, '@/utils/progress': {},
    'date-fns': require('date-fns'), 'date-fns-tz': require('date-fns-tz'), './ClaimBonusButton': {},
  }).default
  const html = renderToStaticMarkup(await card({ userId: 'member', communityId: 'community', talentEnabled: true }))
  assert.match(html, /조회 실패.*FL-temporary-/)
  assert.doesNotMatch(html, /0%|보상 수령 완료/)
  assert.equal(logs[0].operation, 'dashboard.weekly.community.read')
})

test('recovery screen never renders exception messages and keeps the log reference visible', () => {
  const { renderToStaticMarkup } = require('react-dom/server')
  const Recovery = load('src/components/ErrorRecovery.tsx', { 'react/jsx-runtime': require('react/jsx-runtime') }).default
  const html = renderToStaticMarkup(require('react').createElement(Recovery, { error: { message: 'private database text', digest: 'FL-configuration-example' }, retry() {} }))
  assert.match(html, /서비스 설정|FL-configuration-example/)
  assert.doesNotMatch(html, /private database text/)
})
