/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load } = require('./helpers/action-errors.cjs')
const { renderToStaticMarkup } = require('react-dom/server')
const helpers = load('src/lib/maintenance-periods.ts')
const id = '10000000-0000-4000-8000-000000000001'

test('manual periods use Korean wall time and reject normalized dates, reversed ranges and future dates', async () => {
  assert.equal(helpers.koreanDateTime('2026-12-12T01:00'), '2026-12-11T16:00:00.000Z')
  for (const value of ['2026-02-30T01:00', '2026-12-12T25:00', '2026-12-12T01:00Z', '', null, {}]) {
    assert.equal(helpers.koreanDateTime(value), null)
  }
  const calls = []
  const actions = actionSetup({ calls }).actions
  for (const [start, end, reason] of [['2026-02-30T01:00','2026-03-01T01:00','x'],
    ['2026-12-12T02:00','2026-12-12T01:00','x'], ['2099-01-01T01:00','2099-01-01T02:00','x'],
    ['2026-12-12T01:00','2026-12-12T02:20',' ']]) {
    assert.ok((await actions.registerMaintenancePeriod(id,start,end,reason)).error)
  }
  assert.equal(calls.length, 0)
})

function actionSetup({ calls = [], mode = 'off', operator = true, user = true, rpcError = null, throws = false } = {}) {
  let refreshes = 0
  const actions = load('src/app/app/operator/analytics/maintenance-actions.ts', {
    '@/lib/maintenance-periods': helpers,
    '@/lib/maintenance': { maintenanceConfig: () => ({ mode }) },
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: user ? { id: 'operator' } : null } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: operator ? {} : null }) }) }) }),
      rpc: async (name, args) => { calls.push({ name, args }); if (throws) throw Error('secret database text'); return { error: rpcError } },
    }) },
    'next/cache': { revalidatePath: path => { assert.equal(path, '/app/operator/analytics'); refreshes++ } },
  })
  return { actions, calls, refreshes: () => refreshes }
}

test('manual mutation requires current operator and normal operation; successful requests retain retry ID and refresh analytics', async () => {
  for (const options of [{ operator: false }, { user: false }, { mode: 'verify' }, { mode: 'locked' }]) {
    const setup = actionSetup(options)
    assert.ok((await setup.actions.registerMaintenancePeriod(id, '2020-12-12T01:00', '2020-12-12T02:20', 'test')).error)
    assert.ok((await setup.actions.cancelMaintenancePeriod(id, 'undo')).error)
    assert.equal(setup.calls.length, 0)
  }
  const setup = actionSetup()
  assert.equal((await setup.actions.registerMaintenancePeriod(id, '2020-12-12T01:00', '2020-12-12T02:20', ' test ')).success, true)
  assert.deepEqual(JSON.parse(JSON.stringify(setup.calls[0])), { name: 'register_maintenance_period', args: {
    p_id: id, p_start: '2020-12-11T16:00:00.000Z', p_end: '2020-12-11T17:20:00.000Z', p_reason: 'test',
  } })
  assert.equal((await setup.actions.cancelMaintenancePeriod(id, ' undo ')).success, true)
  assert.equal(setup.calls[1].args.p_reason, 'undo')
  assert.equal(setup.refreshes(), 2)
})

test('mutation failures stay visible, do not leak DB errors, and do not claim a refresh', async () => {
  for (const options of [{ rpcError: { message: 'secret SQL' } }, { throws: true }]) {
    const setup = actionSetup(options)
    const result = await setup.actions.cancelMaintenancePeriod(id, 'undo')
    assert.ok(result.error)
    assert.doesNotMatch(result.error, /secret/)
    assert.equal(setup.refreshes(), 0)
  }
})

test('period panel exposes ongoing/cancelled history, bounded pages, safe links, and explicit DB failure', async () => {
  const Panel = load('src/app/app/operator/analytics/MaintenancePeriodPanel.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/link': { default: 'a' }, 'date-fns-tz': require('date-fns-tz'),
    './MaintenancePeriodControls': { RegisterMaintenancePeriod: 'register-form', CancelMaintenancePeriod: 'cancel-form' },
  }).default
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: String(i), source: 'manual', started_at: '2026-12-11T16:00:00Z',
    ended_at: i ? '2026-12-11T17:20:00Z' : null, reason: 'test', cancelled_at: i === 1 ? '2026-12-12T00:00:00Z' : null, cancellation_reason: 'undo' }))
  const db = { rpc: async (name, args) => {
    assert.equal(name, 'list_maintenance_periods'); assert.equal(args.p_page, 2)
    return { data: { ongoing: true, rows } }
  } }
  const html = renderToStaticMarkup(await Panel({ db, days: 7, page: 2, query: { days: '7', q: 'safe', maintenancePage: '2' } }))
  assert.match(html, /자동 점검 진행 중/)
  assert.match(html, /2026-12-12 01:00:00/)
  assert.match(html, /제외 취소/)
  assert.match(html, /maintenancePage=3/)
  assert.match(html, /q=safe/)
  assert.equal((html.match(/<cancel-form /g) || []).length, 18)
  const failed = renderToStaticMarkup(await Panel({ db: { rpc: async () => { throw Error('offline') } }, days: 7, page: 1, query: {} }))
  assert.match(failed, /점검 구간을 불러오지 못했습니다/)
  assert.doesNotMatch(failed, /해당 기간의 점검 구간이 없습니다/)
})
