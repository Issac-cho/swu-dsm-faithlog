/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')

function setup() {
  const slots = [], calls = []
  let cursor = 0, task, fail = false
  const hooks = {
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], value => { slots[i] = value }]
    },
    useRef(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = { current: initial }
      return slots[i]
    },
    useTransition() { return [false, callback => { task = callback() }] },
  }
  const scope = { exports: {}, require(name) {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === 'react') return hooks
    if (name === 'react/jsx-runtime') return require(name)
    if (name === '@/components/ui/checkbox') return { Checkbox: 'checkbox' }
    if (name === '@/components/ui/input') return { Input: 'input' }
    if (name === '@/components/ui/button') return { Button: 'button' }
    if (name === '@/lib/prayer') return { prayerMinutes: (h, m) => Number(h) * 60 + Number(m) }
    if (name === './actions') return { savePrayerRecord: async (...args) => {
      calls.push(args)
      if (fail === 'transport') throw new Error('private transport error')
      return fail ? { error: '연결 오류' } : { success: true }
    } }
    throw new Error(name)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/app/prayer/PrayerInput.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, scope)
  return {
    render() { cursor = 0; return scope.exports.default({ campaignId: 'campaign', date: '2026-12-01', completed: true, initialMinutes: 90 }) },
    calls, flush: async () => { await task }, setFail: value => { fail = value },
  }
}
function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
const input = (tree, label) => elements(tree).find(e => e.props?.['aria-label'] === label)
const blur = inside => ({ currentTarget: { contains: () => inside }, relatedTarget: null })

test('prayer autosaves once when leaving the time inputs and immediately saves checkbox changes', async () => {
  const ui = setup()
  let tree = ui.render()
  assert.ok(elements(tree).some(e => e.type === 'checkbox'))
  assert.ok(!elements(tree).some(e => e.type === 'button'))
  assert.ok(!JSON.stringify(tree).includes('하루 합계를 입력하세요'))
  input(tree, '기도 시간').props.onChange({ target: { value: '2' } })
  tree = ui.render()
  tree.props.onBlur(blur(true))
  assert.equal(ui.calls.length, 0)
  input(tree, '기도 분').props.onChange({ target: { value: '15' } })
  ui.render().props.onBlur(blur(false))
  await ui.flush()
  assert.equal(ui.calls[0].slice(2).join(','), '2,15,true')
  tree = ui.render()
  tree.props.onBlur(blur(false))
  assert.equal(ui.calls.length, 1)
  input(tree, '기도').props.onCheckedChange(false)
  await ui.flush()
  assert.equal(ui.calls[1].slice(2).join(','), '0,0,false')
  assert.equal(input(ui.render(), '기도 시간').props.value, '0')
})

test('failed auto-save retains time and allows retry', async () => {
  const ui = setup()
  ui.setFail(true)
  input(ui.render(), '기도 분').props.onChange({ target: { value: '45' } })
  ui.render().props.onBlur(blur(false))
  await ui.flush()
  const tree = ui.render()
  assert.equal(input(tree, '기도 분').props.value, '45')
  const retry = elements(tree).find(e => e.type === 'button')
  assert.ok(retry)
  ui.setFail(false)
  retry.props.onClick()
  await ui.flush()
  assert.ok(!elements(ui.render()).some(e => e.props?.role === 'alert'))
  assert.equal(ui.calls.length, 2)
})

test('lost save response retains edited prayer time and never retries automatically', async () => {
  const ui = setup()
  ui.setFail('transport')
  input(ui.render(), '기도 분').props.onChange({ target: { value: '45' } })
  ui.render().props.onBlur(blur(false))
  await ui.flush()
  assert.equal(input(ui.render(), '기도 분').props.value, '45')
  assert.equal(ui.calls.length, 1)
  const alert = elements(ui.render()).find(e => e.props?.role === 'alert')
  assert.ok(alert)
  assert.doesNotMatch(JSON.stringify(alert), /private transport error/)
})
