/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

test('dirty forms guard navigation once, keep failed changes, and clear only after save or unmount', () => {
  const window = new EventTarget(), document = new EventTarget(), navigation = new EventTarget()
  window.navigation = navigation
  let confirms = 0, allow = false, cleanup, baseline, effect, markSaved
  window.confirm = () => { confirms++; return allow }
  const context = { exports: {}, window, document, require: name => name === '@/lib/page-recovery' ? { isConfirmedReload: () => false } : ({
    useState(initial) { baseline ??= initial; return [baseline, value => { baseline = value }] },
    useEffect(callback) { effect = callback },
  }) }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/app/admin/useUnsavedChanges.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, context)
  function render(value) { cleanup?.(); markSaved = context.exports.useUnsavedChanges(value); cleanup = effect() }
  function move() {
    const event = new Event('navigate', { cancelable: true })
    event.destination = { sameDocument: true }
    navigation.dispatchEvent(event)
    return event.defaultPrevented
  }
  render('pink'); assert.equal(move(), false)
  render('blue'); assert.equal(move(), true); assert.equal(confirms, 1)
  // A failed save does not acknowledge the current signature.
  assert.equal(move(), true)
  const unload = new Event('beforeunload', { cancelable: true })
  Object.defineProperty(unload, 'returnValue', { value: '', writable: true })
  window.dispatchEvent(unload); assert.equal(unload.defaultPrevented, true)
  allow = true; assert.equal(move(), false)
  markSaved(); render('blue'); assert.equal(move(), false)
  render('green'); cleanup(); assert.equal(move(), false)
})
