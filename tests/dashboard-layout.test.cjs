/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, imports = {}) {
  const context = { exports: {}, console: { error() {} }, require: name => {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name in imports) return imports[name]
    if (['react/jsx-runtime', 'date-fns', 'date-fns-tz'].includes(name)) return require(name)
    if (name === '@/components/RecoveryPageMarker') return { default: () => null }
    throw new Error(`Unexpected import: ${name}`)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}
const modules = load('src/lib/community-modules.ts')
const dashboard = load('src/lib/dashboard-layout.ts', { './community-modules': modules })

test('defaults retain summary cards and hide optional shortcuts', () => {
  const layout = dashboard.defaultDashboardLayout()
  assert.equal(dashboard.isDashboardLayout(layout), true)
  assert.equal(layout.filter(item => item.visible).map(item => item.id).join(','), 'notice,today,weekly,commitment,ranking')
  for (const value of [null, [], {}, [...layout, layout[0]], layout.map(() => layout[0]),
    layout.map((entry, index) => index ? entry : { id: 'unknown', visible: true }),
    layout.map((entry, index) => index ? entry : { ...entry, visible: 1 }),
    layout.map((entry, index) => index ? entry : { ...entry, html: '<script>' })]) {
    assert.equal(dashboard.isDashboardLayout(value), false)
  }
})

test('all module combinations gate cards without modifying saved order or selections', () => {
  const layout = dashboard.defaultDashboardLayout().reverse().map(item => ({ ...item, visible: true }))
  const before = JSON.stringify(layout)
  for (let mask = 0; mask < 2 ** modules.MODULES.length; mask++) {
    const enabled = modules.MODULES.filter((_, index) => mask & (1 << index)).map(module => module.id)
    const visible = dashboard.visibleDashboardCards(layout, enabled)
    assert.equal(visible.includes('ranking'), enabled.includes('cell') && enabled.includes('talent') && enabled.includes('checklist'))
    for (const id of ['today', 'weekly']) assert.equal(visible.includes(id), enabled.includes('checklist'))
    assert.equal(visible.includes('commitment'), enabled.includes('reflection'))
    for (const id of ['notice', 'cell', 'shepherd', 'directory']) assert.equal(visible.includes(id), enabled.includes(id))
    assert.equal(JSON.stringify(layout), before)
  }
  assert.equal(dashboard.visibleDashboardCards(layout, []).length, 0)
  assert.equal(dashboard.visibleDashboardCards(layout, modules.MODULES.map(module => module.id)).join(','), layout.map(item => item.id).join(','))
})

test('moving cards preserves visibility and does not mutate the input or cross boundaries', () => {
  const layout = dashboard.defaultDashboardLayout()
  const moved = dashboard.moveDashboardCard(layout, 5, -1)
  assert.equal(moved[4].id, 'cell')
  assert.equal(moved[4].visible, false)
  assert.equal(layout[4].id, 'ranking')
  assert.equal(dashboard.moveDashboardCard(layout, 0, -1), layout)
  assert.equal(dashboard.moveDashboardCard(layout, 7, 1), layout)
})

test('save rejects malformed settings and requires authentication before issuing the RPC', async () => {
  let user = null
  let writes = 0
  const action = load('src/app/app/admin/dashboard-actions.ts', {
    '@/lib/dashboard-layout': dashboard,
    'next/cache': { revalidatePath() {} },
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user } }) },
      rpc: async () => { writes++; return { error: null } },
    }) },
  })
  assert.ok((await action.updateDashboardLayout('community', [])).error)
  assert.ok((await action.updateDashboardLayout('community', dashboard.defaultDashboardLayout())).error)
  assert.equal(writes, 0)
  user = { id: 'admin' }
  assert.ok((await action.updateDashboardLayout('community', dashboard.defaultDashboardLayout())).success)
  assert.equal(writes, 1)
})

test('dashboard renders saved order and skips data requests for hidden or unavailable cards', async () => {
  let enabled = ['checklist', 'reflection', 'cell', 'talent']
  let layout = dashboard.defaultDashboardLayout().map(item => ({ ...item, visible: false }))
  const queries = []
  let failingTable = null
  let noticeBody = null
  const supabase = {
    from(table) {
      queries.push(table)
      const result = { data: table === 'communities' ? { name: 'Test' } : table === 'weekly_reflections' ? { commitment: 'Our goal' } : table === 'community_notices' ? { body: noticeBody } : [], error: table === failingTable ? { code: '08006' } : null }
      const query = new Proxy({}, { get: (_, key) => key === 'then'
        ? (resolve, reject) => Promise.resolve(result).then(resolve, reject) : () => query })
      return query
    },
    rpc: async name => { queries.push(name); return { data: [], error: null } },
  }
  const page = load('src/app/app/dashboard/page.tsx', {
    '@/lib/engagement-alarms': { rankCellTotals: cells => cells.map((cell, i) => ({ ...cell, rank: i + 1 })) },
    '@/lib/server-errors': { checkServerRead: (operation, error) => { if (error) throw error }, logServerFailure: () => 'FL-test' },
    '@/components/ReadFailureCard': { default: ({ title, reference }) => require('react').createElement('section', null, title, reference, '정보를 불러오지 못했습니다') },
    '@/lib/community-modules-server': { getCommunityContext: async () => ({
      supabase, user: { id: 'member' }, membership: { community_id: 'community', role: 'member' }, modules: enabled,
    }) },
    '@/lib/community-modules': modules,
    '@/lib/dashboard-layout': dashboard,
    '@/lib/dashboard-layout-server': { getDashboardLayout: async () => layout },
    '@/utils/progress': { calculateDayProgress: () => ({ total: 0, completed: 0, percentage: 0 }) },
    'next/link': { default: 'a' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ChristmasEffects': { ChristmasCard: ({ children }) => require('react').createElement('div', null, children) },
    '@/components/ui/card': { Card: 'section', CardHeader: 'header', CardTitle: 'h2', CardContent: 'div', CardDescription: 'p' },
    './WeeklyProgressCard': { default: () => { throw new Error('Hidden weekly card was rendered') } },
  }).default
  let html = renderToStaticMarkup(await page())
  assert.equal(queries.join(','), 'communities')
  assert.match(html, /표시할 대시보드 카드가 없습니다/)
  layout = dashboard.defaultDashboardLayout().map(item => ({ ...item, visible: ['today', 'commitment'].includes(item.id) })).reverse()
  queries.length = 0
  html = renderToStaticMarkup(await page())
  assert.ok(html.indexOf('이번 주 다짐') < html.indexOf('오늘의 체크리스트'))
  assert.ok(queries.includes('weekly_reflections'))
  assert.ok(queries.includes('checklist_records'))
  assert.equal(queries.includes('get_cell_talent_totals'), false)
  failingTable = 'checklist_records'
  html = renderToStaticMarkup(await page())
  assert.match(html, /FL-test/)
  assert.match(html, /정보를 불러오지 못했습니다/)
  assert.doesNotMatch(html, /0%/)
  assert.match(html, /Our goal/)
  failingTable = null
  enabled = ['cell']
  queries.length = 0
  html = renderToStaticMarkup(await page())
  assert.equal(queries.join(','), 'communities')
  assert.doesNotMatch(html, /오늘의 체크리스트|이번 주 다짐|공동체 셀 랭킹/)
  enabled = ['notice', 'reflection']
  layout = dashboard.defaultDashboardLayout()
  queries.length = 0
  noticeBody = 'Welcome\nTogether'
  html = renderToStaticMarkup(await page())
  assert.ok(html.indexOf('공동체 공지') < html.indexOf('이번 주 다짐'))
  assert.match(html, /Welcome\s+Together/)
  noticeBody = '  \n  '
  html = renderToStaticMarkup(await page())
  assert.doesNotMatch(html, /공동체 공지/)
  noticeBody = 'Welcome'
  layout = dashboard.moveDashboardCard(layout, 0, 1)
  layout = dashboard.moveDashboardCard(layout, 1, 1)
  layout = dashboard.moveDashboardCard(layout, 2, 1)
  html = renderToStaticMarkup(await page())
  assert.ok(html.indexOf('이번 주 다짐') < html.indexOf('공동체 공지'))
  layout = layout.map(item => item.id === 'notice' ? { ...item, visible: false } : item)
  queries.length = 0
  html = renderToStaticMarkup(await page())
  assert.ok(!queries.includes('community_notices'))
  assert.doesNotMatch(html, /공동체 공지/)

})
