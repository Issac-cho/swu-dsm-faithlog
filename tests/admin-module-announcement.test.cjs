const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function setup(storage) {
  const window = new EventTarget()
  window.localStorage = storage
  const context = { exports: {}, window, Event, Set }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/admin-module-announcement.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, context)
  return { model: context.exports, window }
}

test('audience is limited to community admin and sub_admin, not member or operator alone', () => {
  const { model } = setup({})
  for (const role of ['admin', 'sub_admin']) assert.equal(model.canSeeModuleAnnouncement(role), true)
  for (const role of ['member', 'operator', '', null, undefined]) assert.equal(model.canSeeModuleAnnouncement(role), false)
})

test('acknowledgement persists per account and community, survives reload and updates other subscribers', () => {
  const rows = new Map()
  const storage = { getItem: key => rows.get(key), setItem: (key, value) => rows.set(key, value) }
  const { model, window } = setup(storage)
  const first = model.createModuleAnnouncementStore('admin-a', 'community-a')
  const second = model.createModuleAnnouncementStore('admin-b', 'community-a')
  const otherCommunity = model.createModuleAnnouncementStore('admin-a', 'community-b')
  assert.equal(first.getServerSnapshot(), false)
  assert.equal(first.getSnapshot(), true)
  let changes = 0
  const unsubscribe = first.subscribe(() => changes++)
  first.dismiss()
  assert.equal(changes, 1)
  assert.equal(first.getSnapshot(), false)
  assert.equal(second.getSnapshot(), true)
  assert.equal(otherCommunity.getSnapshot(), true)
  assert.equal(setup(storage).model.createModuleAnnouncementStore('admin-a', 'community-a').getSnapshot(), false)
  window.dispatchEvent(new Event('storage'))
  assert.equal(changes, 2)
  unsubscribe()
  first.dismiss()
  assert.equal(changes, 2)
})

test('unavailable browser storage still allows dismissal throughout the current session', () => {
  const { model } = setup({ getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') } })
  const first = model.createModuleAnnouncementStore('admin', 'community')
  assert.equal(first.getSnapshot(), true)
  assert.doesNotThrow(() => first.dismiss())
  assert.equal(first.getSnapshot(), false)
  assert.equal(model.createModuleAnnouncementStore('admin', 'community').getSnapshot(), false)
})
