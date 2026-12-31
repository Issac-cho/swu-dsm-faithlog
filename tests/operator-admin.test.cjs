/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction, serverErrors } = require('./helpers/action-errors.cjs')

function load(file, imports) {
  const context = { exports: {}, URLSearchParams, require: name => {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    if (name === '@/lib/server-errors') return serverErrors
    if (name === '@/lib/community-closure') return { closureFrozen: () => false }
    if (name === '@/lib/community-closure-server' || name === './community-closure-server') return { closureEnabled: () => false, closureStatus: async () => null, closureAdmission: async () => null }
    if (name === '@/components/CommunityClosureControls') return { default: () => null }
    throw new Error(`Unexpected import: ${name}`)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}
const modules = load('src/lib/community-modules.ts', {})
const navigation = load('src/lib/admin-navigation.ts', { './community-modules': modules })
const pagePath = 'src/app/app/operator/communities/[id]/manage/page.tsx'

function setup({ operator = true, enabled = modules.MODULES.map(m => m.id), prayerError = null, role = null } = {}) {
  const calls = [], components = {}
  const campaign = { id: 'campaign', community_id: 'target', start_date: '2026-12-01', end_date: '2026-12-31', target_minutes: 600 }
  const supabase = {
    rpc: async () => ({ data: [], error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    from(table) {
      const call = { table, filters: [] }; calls.push(call)
      const data = table === 'system_operators' ? (operator ? { user_id: 'operator' } : null)
        : table === 'communities' ? { name: 'Target', join_password: 'secret' }
        : table === 'community_memberships' ? (role && call.filters.some(([key]) => key === 'user_id') ? { community_id: 'target', role } : [{ id: 'member', user_id: 'member', role: 'member', profile: { name: 'Member' } }])
        : table === 'prayer_campaigns' ? [campaign]
        : table === 'cells' ? [{ id: 'cell', name: 'Cell' }] : table === 'notification_schedules' ? null : []
      const query = new Proxy({}, { get: (_, key) => key === 'then'
        ? (resolve, reject) => Promise.resolve({ data: table === 'community_memberships' && role && call.filters.some(([key]) => key === 'user_id') ? { community_id: 'target', role } : data, error: table === 'prayer_campaigns' ? prayerError : null }).then(resolve, reject)
        : (...args) => { if (key === 'eq') call.filters.push(args); return query } })
      return query
    },
  }
  const imports = {
    '@/app/app/admin/AdminNavigation': { default: () => null },
    '@/lib/admin-navigation': navigation,
    '@/lib/community-theme-server': { getCommunityTheme: async () => ({ theme: 'pink', failed: false }) },
    '@/lib/notifications-server': { pushConfigured: () => false },
    '@/lib/community-modules': modules,
    '@/lib/community-modules-server': { getCommunityModules: async () => enabled },
    '@/lib/dashboard-layout-server': { getDashboardLayout: async () => [] },
    '@/utils/supabase/server': { createClient: async () => supabase },
    'next/navigation': { redirect() { throw new Error('redirect') } },
    'next/link': { default: 'a' },
    '@/components/ui/button': { buttonVariants: () => '' },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardContent', 'CardHeader', 'CardTitle'].map(n => [n, 'div'])),
    '@/components/ui/table': Object.fromEntries(['Table', 'TableBody', 'TableCell', 'TableHead', 'TableHeader', 'TableRow'].map(n => [n, 'div'])),
  }
  for (const name of ['NoticeSettings', 'NotificationSettings', 'ThemeSettings', 'PrayerSettings', 'CellManager', 'ResetTalentsButton', 'DashboardEditor', 'ModuleManager', 'CreateCellForm', 'CellAssigner', 'AdminShepherdManager', 'TalentPolicyManager', 'CommunitySettings', 'RemoveMemberButton', 'ChangeRoleButton']) {
    const component = () => null
    components[name] = component
    imports[`@/app/app/admin/${name}`] = { default: component }
    imports[`./${name}`] = { default: component }
  }
  const page = load(role ? 'src/app/app/admin/page.tsx' : pagePath, imports).default
  return { page, calls, components, campaign }
}

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  if (!tree || typeof tree !== 'object') return []
  return [tree, ...elements(tree.props?.children)]
}

test('force control exposes every control through its own task and scopes queries to the requested community', async () => {
  const visited = new Set()
  for (const group of navigation.adminGroups(modules.MODULES.map(m => m.id), false)) {
    for (const task of group.tasks) {
      const { page, calls, components, campaign } = setup()
      const tree = elements(await page({ params: Promise.resolve({ id: 'target' }), searchParams: Promise.resolve({ group: group.id, task: task.id }) }))
      for (const [name, component] of Object.entries(components)) if (tree.some(e => e.type === component)) visited.add(name)
      if (task.id === 'prayer') assert.equal(tree.find(e => e.type === components.PrayerSettings).props.campaigns[0], campaign)
      if (task.id === 'reset') assert.equal(tree.find(e => e.type === components.ResetTalentsButton).props.communityId, 'target')
      for (const call of calls.filter(c => !['system_operators', 'communities'].includes(c.table))) {
        assert.ok(call.filters.some(([key, value]) => key === 'community_id' && value === 'target'), call.table)
      }
    }
  }
  assert.equal(visited.size, Object.keys(setup().components).length)
})

test('landing skips expensive queries and disabled or mismatched tasks cannot render controls', async () => {
  const { page, calls, components } = setup({ enabled: [] })
  const tree = elements(await page({ params: Promise.resolve({ id: 'target' }) }))
  assert.ok(!tree.some(e => Object.values(components).includes(e.type)))
  assert.ok(!calls.some(c => ['community_memberships', 'prayer_campaigns', 'cells', 'talent_policies', 'shepherd_relationships'].includes(c.table)))
  for (const query of [{ group: 'talents', task: 'reset' }, { group: 'people', task: 'cells' }, { group: 'appearance', task: 'members' }]) {
    await assert.rejects(page({ params: Promise.resolve({ id: 'target' }), searchParams: Promise.resolve(query) }), /redirect/)
  }
})

test('nonoperators cannot load community controls and prayer query errors are not treated as empty settings', async () => {
  const denied = setup({ operator: false })
  await denied.page({ params: Promise.resolve({ id: 'target' }) })
  assert.equal(denied.calls.map(c => c.table).join(','), 'system_operators')
  const failed = setup({ prayerError: { message: 'unavailable' } })
  await assert.rejects(failed.page({ params: Promise.resolve({ id: 'target' }), searchParams: Promise.resolve({ group: 'prayer', task: 'prayer' }) }), error => error.digest.startsWith('FL-'))
})

test('all module combinations preserve dependencies and stored notification settings remain reachable', () => {
  const ids = modules.MODULES.map(m => m.id)
  for (let mask = 0; mask < 2 ** ids.length; mask++) {
    const enabled = ids.filter((_, i) => mask & (1 << i))
    const groups = navigation.adminGroups(enabled, false)
    const tasks = groups.flatMap(group => group.tasks.map(task => task.id))
    assert.equal(tasks.includes('cells'), enabled.includes('cell'))
    assert.equal(tasks.includes('shepherd'), enabled.includes('shepherd'))
    assert.equal(tasks.includes('reset'), enabled.includes('talent') && enabled.includes('checklist'))
    assert.equal(tasks.includes('prayer'), enabled.includes('prayer') && enabled.includes('checklist'))
    assert.equal(tasks.includes('notifications'), enabled.includes('notifications'))
    assert.ok(navigation.adminGroups(enabled, true).flatMap(group => group.tasks).some(task => task.id === 'notifications'))
  }
  assert.equal(navigation.adminHref('/app/admin', 'people', 'members'), '/app/admin?group=people&task=members')
})

test('module admin guard permits an operator without membership, denies outsiders and disabled modules', async () => {
  let operator = true, enabled = ['checklist', 'cell', 'talent', 'shepherd', 'prayer']
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    from(table) {
      const query = new Proxy({}, { get: (_, key) => key === 'then'
        ? resolve => resolve({ data: table === 'community_memberships' ? null : table === 'system_operators' ? (operator ? { user_id: 'operator' } : null) : { enabled_modules: enabled }, error: null })
        : () => query })
      return query
    },
  }
  const { moduleActionError } = load('src/lib/community-modules-server.ts', {
    'server-only': {}, react: { cache: fn => fn }, 'next/navigation': {},
    '@/utils/supabase/server': {}, './community-modules': modules,
    './auth-server': {}, './server-errors': { checkServerRead: (_operation, error) => { if (error) throw error } },
  })
  for (const id of ['cell', 'talent', 'shepherd', 'prayer']) assert.equal(await moduleActionError(client, id, 'target', true), null)
  operator = false
  assert.ok(await moduleActionError(client, 'cell', 'target', true))
  operator = true; enabled = []
  assert.ok(await moduleActionError(client, 'cell', 'target', true))
})

test('bonus writes refresh operator pages as well as administrator pages', async () => {
  const refreshed = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
    from(table) {
      const query = new Proxy({}, { get: (_, key) => key === 'then'
        ? resolve => resolve({ data: table === 'system_operators' ? { user_id: 'operator' } : table === 'talent_policies' ? { id: 'policy' } : null, error: null })
        : () => query })
      return query
    },
  }
  const actions = load('src/app/app/admin/actions.ts', {
    '@/lib/community-modules-server': { moduleActionError: async () => null },
    '@/utils/supabase/server': { createClient: async () => client },
    'next/cache': { revalidatePath: (...args) => refreshed.push(args.join(':')) },
  })
  assert.ok((await actions.createBonusPolicy('target', '기도', 10, '2026-12-01', '2026-12-31', '2026-12-31T23:59:59+09:00', 'Bonus')).success)
  assert.ok((await actions.deleteBonusPolicy('policy', 'target')).success)
  assert.equal(refreshed.join(','), '/app:layout,/app:layout')
})

test('community administrators keep distinct role controls and ordinary members cannot load controls', async () => {
  for (const role of ['admin', 'sub_admin', 'member']) {
    const { page, calls, components } = setup({ role })
    const tree = elements(await page({ searchParams: Promise.resolve({ group: 'people', task: 'members' }) }))
    assert.equal(tree.some(e => e.type === components.ChangeRoleButton), role === 'admin')
    assert.equal(tree.some(e => e.type === components.RemoveMemberButton), role !== 'member')
    if (role === 'member') assert.equal(calls.length, 1)
  }
})
