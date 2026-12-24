const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(storage) {
  const window = new EventTarget()
  window.localStorage = storage
  const context = { exports: {}, window, Event }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/brand-notice.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, context)
  return { notice: context.exports, window }
}

test('acknowledgement survives reload, notifies subscribers, and stays hidden during SSR', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  const { notice } = load(storage)
  assert.equal(notice.serverBrandNoticeSnapshot(), false)
  assert.equal(notice.brandNoticeSnapshot(), true)
  let changes = 0
  const unsubscribe = notice.subscribeBrandNotice(() => changes++)
  notice.dismissBrandNotice()
  assert.equal(changes, 1)
  assert.equal(notice.brandNoticeSnapshot(), false)
  assert.equal(load(storage).notice.brandNoticeSnapshot(), false)
  unsubscribe()
  notice.dismissBrandNotice()
  assert.equal(changes, 1)
})

test('blocked browser storage never prevents dismissal; other tabs can refresh their snapshot', () => {
  const broken = load({ getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') } })
  assert.equal(broken.notice.brandNoticeSnapshot(), true)
  assert.doesNotThrow(() => broken.notice.dismissBrandNotice())
  assert.equal(broken.notice.brandNoticeSnapshot(), false)
  let read = null
  const other = load({ getItem: () => read })
  let changed = false
  other.notice.subscribeBrandNotice(() => { changed = true })
  read = 'read'
  other.window.dispatchEvent(new Event('storage'))
  assert.equal(changed, true)
  assert.equal(other.notice.brandNoticeSnapshot(), false)
})
