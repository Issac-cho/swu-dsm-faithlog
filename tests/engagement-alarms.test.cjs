/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file, imports = {}, globals = {}) {
  const context = { exports: {}, Intl, URL, require: name => {
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    throw new Error(name)
  }, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, context)
  return context.exports
}
const notifications = load('src/lib/notifications.ts')
const helpers = load('src/lib/engagement-alarms.ts', { './notifications': notifications })
const items = load('src/lib/notification-items.ts', { './notifications': notifications })
test('checklist alarms accept only four system items and six intervals, including all-off', () => {
  const alarm = { start_time: '21:00', interval_hours: 3, enabled_items: ['통독', '기도'] }
  assert.ok(helpers.validChecklistAlarm(alarm))
  assert.ok(helpers.validChecklistAlarm({ ...alarm, enabled_items: [] }))
  for (const patch of [{ start_time: '25:00' }, { interval_hours: 4 }, { interval_hours: '3' }, { enabled_items: ['통독', '통독'] }, { enabled_items: ['custom'] }, { enabled_items: null }]) {
    assert.equal(helpers.validChecklistAlarm({ ...alarm, ...patch }), false)
  }
})
test('ranking preserves ties and input while displaying competition ranks consistently', () => {
  const cells = [{ cell_id: 'c', cell_name: 'C', total_talent: 2 }, { cell_id: 'b', cell_name: 'B', total_talent: 10 }, { cell_id: 'a', cell_name: 'A', total_talent: 10 }]
  const ranked = helpers.rankCellTotals(cells)
  assert.equal(ranked.map(c => `${c.cell_id}:${c.rank}`).join(','), 'a:1,b:1,c:3')
  assert.equal(cells.map(c => c.cell_id).join(','), 'c,b,a')
})
test('engagement actions validate input before RPC and preserve failed settings', async () => {
  const calls = [], refresh = []; let fail = false
  const actions = load('src/app/app/notifications/engagement-actions.ts', {
    '@/lib/engagement-alarms': helpers, '@/lib/notification-items': items,
    '@/lib/action-errors': { expectedActionError: error => ({ error }), actionFailure: () => ({ error: 'safe' }) },
    '@/utils/supabase/server': { createClient: async () => ({ rpc: async (...args) => { calls.push(args); return { error: fail ? {} : null } } }) },
    'next/cache': { revalidatePath: path => refresh.push(path) },
  })
  const community = '00000000-0000-0000-0000-000000000001'
  assert.ok((await actions.saveChecklistAlarm(community, {})).error)
  assert.ok((await actions.setRankAlarmPreference(community, 'unknown', true)).error)
  assert.equal(calls.length, 0)
  assert.ok((await actions.saveChecklistAlarm(community, { start_time: '07:00', interval_hours: 1, enabled_items: ['큐티'] })).success)
  assert.equal(calls[0][0], 'save_checklist_alarm')
  assert.equal(calls[0][1].p_items.join(','), '큐티')
  const count = refresh.length; fail = true
  assert.ok((await actions.setRankAlarmPreference(community, 'cell_leader', false)).error)
  assert.equal(refresh.length, count)
})

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
test('personal settings keep four independent switches; save failure keeps edited choices', async () => {
  const slots = [], calls = []; let cursor = 0, task, fail = true
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
    useTransition: () => [false, fn => { task = fn() }],
  }
  const View = load('src/app/app/settings/EngagementAlarmPreferences.tsx', {
    react: hooks, '@/lib/client-action': { callAction: (_action, run) => run() }, '@/lib/engagement-alarms': helpers, '@/lib/notifications': notifications,
    '../notifications/engagement-actions': { saveChecklistAlarm: async (...args) => { calls.push(args); return fail ? { error: 'Save failed' } : { success: true } },
      setRankAlarmPreference: async () => ({ error: 'Save failed' }) },
    '@/components/ui/input': { Input: 'input' }, '@/components/ui/button': { Button: 'button' },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardHeader', 'CardTitle', 'CardContent'].map(n => [n, 'div'])),
  }).default
  const community = { id: 'c', name: 'C', checklistActive: true, availableItems: ['통독', '기도', '큐티', '적용'], hasCell: true,
    rankActive: true, overtakenAvailable: true, leaderAvailable: true, overtakenEnabled: false, leaderEnabled: false, checklist: null }
  const child = elements(View({ communities: [community] })).find(e => typeof e.type === 'function')
  function render() { cursor = 0; return child.type(child.props) }
  const checks = () => elements(render()).filter(e => e.type === 'input' && e.props.type === 'checkbox')
  assert.equal(checks().length, 6)
  checks()[0].props.onChange({ target: { checked: true } })
  assert.equal(checks()[0].props.checked, true)
  assert.equal(checks()[1].props.checked, false)
  elements(render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} }); await task
  assert.equal(calls[0][1].enabled_items.join(','), '통독')
  assert.equal(checks()[0].props.checked, true)
  checks()[4].props.onChange({ target: { checked: true } }); await task
  assert.equal(checks()[4].props.checked, false)
  fail = false
  elements(render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} }); await task
  assert.equal(checks()[0].props.checked, true)
})
