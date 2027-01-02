/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors } = require('./helpers/action-errors.cjs')

function load(file, require = () => { throw new Error('Unexpected import') }) {
  const context = { exports: {}, require: name => name === '@/lib/action-errors' ? actionErrors : require(name), console }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, context)
  return context.exports
}
const modules = load('src/lib/community-modules.ts')

test('all module combinations gate menus, talent dependencies, and relationship permissions', () => {
  for (let mask = 0; mask < (1 << modules.MODULES.length); mask++) {
    const enabled = modules.MODULES.filter((_, index) => mask & (1 << index)).map(m => m.id)
    const has = id => enabled.includes(id)
    assert.equal(modules.hasModule(enabled, 'talent'), has('talent') && has('checklist'))
    assert.equal(modules.hasModule(enabled, 'prayer'), has('prayer') && has('checklist'))
    const urls = modules.communityNav(enabled).map(item => item.href)
    assert.equal(urls.includes('/app/prayer'), has('prayer') && has('checklist'))
    assert.equal(urls.includes('/app/history'), has('checklist'))
    assert.equal(urls.includes('/app/reflection'), has('reflection'))
    for (const id of ['cell', 'shepherd', 'directory', 'intercession']) assert.equal(urls.includes(`/app/${id}`), has(id))
    const viewer = { userId: 'a', role: 'member', cellId: 'one' }
    const target = { userId: 'b', cellId: 'one' }
    assert.equal(modules.canViewMemberHistory(enabled, viewer, target, false), has('checklist') && has('cell'))
    assert.equal(modules.canViewMemberHistory(enabled, { ...viewer, cellId: null }, target, true), has('checklist') && has('shepherd'))
    assert.equal(modules.canViewMemberHistory(enabled, { ...viewer, role: 'admin' }, target, false), has('checklist'))
    assert.equal(modules.canViewMemberHistory(enabled, viewer, { ...target, userId: 'a' }, false), has('checklist'))
  }
})

test('settings reject forged modules and invalid dependencies before calling the database', async () => {
  let writes = 0
  const actions = load('src/app/app/admin/module-actions.ts', name => {
    if (name === '@/lib/community-modules') return modules
    if (name === 'next/cache') return { revalidatePath() {} }
    if (name === '@/utils/supabase/server') return { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'a' } } }) },
      rpc: async () => { writes++; return { error: null } },
    }) }
    throw new Error(name)
  })
  for (const enabled of [null, ['unknown'], ['talent'], ['prayer'], ['cell', 'cell'], [null]]) {
    assert.ok((await actions.updateCommunityModules('community', enabled)).error)
  }
  assert.equal(writes, 0)
  assert.ok((await actions.updateCommunityModules('community', [])).success)
  assert.ok((await actions.updateCommunityModules('community', ['checklist', 'talent'])).success)
  assert.ok((await actions.updateCommunityModules('community', ['intercession'])).success)
  assert.equal(writes, 3)
})

test('a stale reward button cannot call the reward RPC after talent is disabled', async () => {
  let calls = 0
  const actions = load('src/app/app/dashboard/actions.ts', name => {
    if (name === '@/lib/community-modules-server') return { moduleActionError: async () => ({ error: '기능 사용 중지' }) }
    if (name === 'next/cache') return { revalidatePath() {} }
    return { createClient: async () => ({ rpc: async () => { calls++; return { error: null } } }) }
  })
  assert.equal((await actions.claimPerfectWeekBonus('2026-11-15')).error, '기능 사용 중지')
  assert.equal(calls, 0)
})
