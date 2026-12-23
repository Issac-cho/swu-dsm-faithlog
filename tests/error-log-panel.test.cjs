/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./helpers/action-errors.cjs')
const { renderToStaticMarkup } = require('react-dom/server')
const id = 'FL-temporary-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const fixture = { reference: id, occurred_at: new Date().toISOString(), sources: ['action', 'server'], record: {
  version: 1, source: 'action', category: 'temporary', severity: 'error', operation: 'saveReflection', code: '08006',
  publicMessage: '안내 문구', message: 'fetch failed',
} }

function setup(result = { data: [fixture], error: null }, observed = { data: [], error: null }) {
  const calls = []
  let observationQuery = false
  const query = new Proxy({}, { get: (_, key) => key === 'then' ? (resolve, reject) => Promise.resolve(observationQuery ? observed : result).then(resolve, reject)
    : (...args) => { calls.push([key, ...args]); return query } })
  const Panel = load('src/app/app/operator/analytics/ErrorLogPanel.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'), 'date-fns-tz': require('date-fns-tz'), 'next/link': { default: 'a' },
  }).default
  return { calls, render: async filters => renderToStaticMarkup(await Panel({ db: { from: table => { observationQuery = table === 'app_error_observations'; calls.push(['from', table]); return query } }, days: 90, filters })) }
}

test('error log query supports safe reference/category/layer filters and bounded pagination', async () => {
  const ui = setup()
  const html = await ui.render({ q: id, category: 'temporary', source: 'action', errorPage: '2' })
  assert.match(html, /안내 문구|08006|fetch failed/)
  assert.match(html, /최근 30일/)
  assert.ok(ui.calls.some(call => call[0] === 'range' && call[1] === 20 && call[2] === 40))
  assert.ok(ui.calls.some(call => call[0] === 'contains' && call[1] === 'sources' && call[2][0] === 'action'))
  assert.ok(ui.calls.some(call => call[0] === 'or' && call[1].includes(id)))
  assert.doesNotMatch(html, /client_actor/)
})

test('invalid search cannot inject PostgREST filters or issue a query; DB failure is never shown as empty history', async () => {
  const ui = setup()
  const html = await ui.render({ q: 'x,reference.not.is.null' })
  assert.equal(ui.calls.length, 0)
  assert.match(html, /문의 번호 전체/)
  const failed = setup({ data: null, error: { code: '42P01' } })
  const errorHtml = await failed.render({})
  assert.match(errorHtml, /오류 기록을 불러오지 못했습니다/)
  assert.doesNotMatch(errorHtml, /조건에 맞는 수집 기록이 없습니다/)
})

test('operator details expose named diagnostics and accurately scope later job success', async () => {
  const ui = setup({ data: [{ ...fixture, job_recovered_at: new Date().toISOString(), record: { ...fixture.record, action: 'toggleRecord', failureType: 'deployment_mismatch', connectionCodes: ['ETIMEDOUT'], source: 'job' } }], error: null })
  const html = await ui.render({})
  assert.match(html, /toggleRecord/)
  assert.match(html, /deployment_mismatch/)
  assert.match(html, /ETIMEDOUT/)
  assert.match(html, /준비 단계 성공 확인/)
  assert.match(html, /실제 수신을 뜻하지 않습니다/)
})

test('operator diagnostics distinguish SDK status and auth failure before any DB mutation', async () => {
  const ui = setup({ data: [{ ...fixture, record: { ...fixture.record, status: 400, errorName: 'AuthSessionMissingError', context: { intent: 'read', stage: 'auth.getUser', mutationOutcome: 'not_started', statusOrigin: 'sdk' } } }], error: null })
  const html = await ui.render({})
  assert.match(html, /조회.*auth.getUser.*DB 변경 시작 전/)
  assert.match(html, /AuthSessionMissingError/)
  assert.match(html, /HTTP 응답 상태와 다를 수/)
})

test('browser observations and recovery appear separately, and missing migration preserves the base incident list', async () => {
  const ui = setup(undefined, { data: [
    { reference: id, kind: 'error', observed_at: new Date().toISOString(), data: { pageId: 'page-id', clientDeploymentId: 'dpl_old123', collectorDeploymentId: 'dpl_new456', request: { kind: 'route_data', httpStatus: null } } },
    { reference: id, kind: 'recovery', observed_at: new Date().toISOString(), data: { method: 'retry', outcome: 'page_rendered', attemptId: 'attempt-id' } },
  ], error: null })
  const html = await ui.render({})
  assert.match(html, /dpl_old123/)
  assert.match(html, /route_data/)
  assert.match(html, /정상 페이지 분기 표시 관측/)
  assert.match(html, /원래 저장·삭제의 성공을 증명하지/)
  const missing = await setup(undefined, { data: null, error: { code: '42P01' } }).render({})
  assert.match(missing, /브라우저 상세 관측을 불러오지 못했습니다/)
  assert.match(missing, /안내 문구/)
})

test('operator authorization is required before error/usage access, and error panel survives usage summary failure', async () => {
  let operator = null, reads = 0, summary = null
  const Page = load('src/app/app/operator/analytics/page.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/link': { default: 'a' },
    'next/navigation': { redirect: path => { throw new Error(`redirect:${path}`) } },
    '@/lib/auth-server': { readAuthUser: async () => ({ id: 'user' }) },
    '@/lib/server-errors': { checkServerRead: (_operation, error) => { if (error) throw error } },
    '@/utils/supabase/server': { createClient: async () => ({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: operator }) }) }) }),
      rpc: async () => { reads++; return { data: summary, error: summary ? null : { code: '42P01' } } },
    }) },
    '@/components/ui/card': {}, './ErrorLogPanel': { default: 'error-log-panel' }, './ErrorAlertPanel': { default: 'error-alert-panel' }, './MaintenancePeriodPanel': { default: 'maintenance-period-panel' }, '@/lib/error-alerts': { errorAlertPath: () => '/app/operator/analytics' },
  }).default
  await assert.rejects(Page({ searchParams: Promise.resolve({}) }), /redirect:\/app\/dashboard/)
  assert.equal(reads, 0)
  operator = { user_id: 'user' }
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  assert.match(html, /분석 데이터를 불러오지 못했습니다/)
  assert.match(html, /error-log-panel/)
  summary = { visitors: 999, views: 999, failures: 0 }
  const outdated = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  assert.match(outdated, /점검 분석 SQL 적용 여부/)
  assert.doesNotMatch(outdated, /999/)
})

test('retention endpoint rejects forged credentials before querying and returns sanitized failure', async () => {
  let calls = 0
  const api = load('src/app/api/cron/errors/route.ts', {
    'node:crypto': require('node:crypto'),
    '@/lib/error-store': { errorStoreRpc: async () => { calls++; return { ok: false, reason: 'unavailable' } } },
  }, [], { process: { env: { CRON_SECRET: 'test-secret' } }, Response })
  assert.equal((await api.GET({ headers: new Headers() })).status, 401)
  assert.equal(calls, 0)
  assert.equal((await api.GET({ headers: new Headers({ authorization: 'Bearer test-secret' }) })).status, 503)
  assert.equal(calls, 1)
})
