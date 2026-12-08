/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports, globals = {}) {
  const context = { exports: {}, Intl, URL, require: name => {
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    throw new Error(name)
  }, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}
const helpers = load('src/lib/notifications.ts', {})
const templates = load('src/lib/prayer-notification-messages.ts', {})
const initial = [{ title: 'First', body: 'one' }, { title: 'Second', body: 'two' }, { title: 'Third', body: 'three' }]

function setup(disabled = false) {
  const slots = [], changes = []
  let cursor = 0, timer = null
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }] },
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i] },
    useEffect() {},
  }
  const { default: Editor } = load('src/app/app/admin/PrayerMessageEditor.tsx', {
    react: hooks, '@/lib/notifications': helpers, '@/lib/prayer-notification-messages': templates,
    'lucide-react': Object.fromEntries(['AlignJustify', 'Plus', 'Smile', 'Trash2', 'Wrench'].map(n => [n, n])),
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogHeader', 'DialogTitle'].map(n => [n, n])),
  }, { setTimeout(fn) { timer = fn; return 1 }, clearTimeout() { timer = null }, window: { scrollBy() {}, innerHeight: 900 }, document: { getElementById() { return { focus() {} } } } })
  return { render() { cursor = 0; return Editor({ initialMessages: initial, disabled, onChange: m => changes.push(m) }) }, changes,
    hold() { const fn = timer; timer = null; fn?.() } }
}
function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
const labeled = (tree, label) => elements(tree).find(e => e.props?.['aria-label'] === label)
const buttonText = (tree, text) => elements(tree).find(e => e.type === 'button' && e.props.children === text)
const fields = (tree, prefix) => elements(tree).find(e => e.props?.prefix === prefix)
const titles = ui => Array.from(ui.changes.at(-1) || initial, m => m.title)

test('draft add, popup editing/cancel, duplicate rejection and deletion update the stack', () => {
  const ui = setup()
  fields(ui.render(), '새 문구').props.onChange({ title: 'Fourth', body: 'four' })
  labeled(ui.render(), '입력한 문구 추가').props.onClick()
  assert.deepEqual(titles(ui), ['First', 'Second', 'Third', 'Fourth'])
  assert.equal(fields(ui.render(), '새 문구').props.value.title, '')
  labeled(ui.render(), '문구 2 수정').props.onClick()
  fields(ui.render(), '수정 문구').props.onChange({ title: 'Edited', body: 'edited' })
  buttonText(ui.render(), '취소').props.onClick()
  assert.deepEqual(titles(ui), ['First', 'Second', 'Third', 'Fourth'])
  labeled(ui.render(), '문구 2 수정').props.onClick()
  fields(ui.render(), '수정 문구').props.onChange({ title: 'Edited', body: 'edited' })
  buttonText(ui.render(), '수정 적용').props.onClick()
  assert.deepEqual(titles(ui), ['First', 'Edited', 'Third', 'Fourth'])
  const count = ui.changes.length
  fields(ui.render(), '새 문구').props.onChange({ title: 'Edited', body: 'edited' })
  labeled(ui.render(), '입력한 문구 추가').props.onClick()
  assert.equal(ui.changes.length, count)
  labeled(ui.render(), '문구 2 삭제').props.onClick()
  assert.deepEqual(titles(ui), ['First', 'Third', 'Fourth'])
})

test('four template tabs expose 30 messages each and add selected originals', () => {
  const ui = setup()
  for (let i = 0; i < 4; i++) {
    elements(ui.render()).filter(e => e.props?.role === 'tab')[i].props.onClick()
    const panel = elements(ui.render()).find(e => e.props?.role === 'tabpanel')
    const choices = elements(panel).filter(e => e.type === 'button')
    assert.equal(choices.length, 30)
    choices[29].props.onClick()
    assert.equal(ui.changes.at(-1).at(-1).body, templates.PRAYER_MESSAGE_CATEGORIES[i].messages[29].body)
    const updatedPanel = elements(ui.render()).find(e => e.props?.role === 'tabpanel')
    assert.equal(elements(updatedPanel).filter(e => e.type === 'button')[29].props.disabled, true)
  }
})

test('keyboard and held-pointer reorder preserve row identity; cancelled drag restores order', () => {
  const ui = setup()
  const event = { preventDefault() {}, isPrimary: true, button: 0, pointerId: 1, clientX: 20, clientY: 250 }
  labeled(ui.render(), '문구 1 순서 이동').props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
  assert.deepEqual(titles(ui), ['Second', 'First', 'Third'])
  let list = labeled(ui.render(), '발송할 문구 순서')
  list.props.ref.current = { setPointerCapture() {}, querySelectorAll() {
    return elements(labeled(ui.render(), '발송할 문구 순서')).filter(e => e.type === 'li').map((e, i) => ({
      dataset: { messageId: e.props['data-message-id'] }, getBoundingClientRect: () => ({ top: 200 + i * 100, height: 100 }),
    }))
  } }
  labeled(ui.render(), '문구 1 순서 이동').props.onPointerDown(event)
  ui.hold()
  labeled(ui.render(), '발송할 문구 순서').props.onPointerMove({ ...event, clientY: 450 })
  assert.deepEqual(titles(ui), ['First', 'Third', 'Second'])
  labeled(ui.render(), '발송할 문구 순서').props.onPointerCancel()
  assert.deepEqual(titles(ui), ['Second', 'First', 'Third'])
  labeled(ui.render(), '문구 1 순서 이동').props.onPointerDown(event)
  ui.hold()
  labeled(ui.render(), '발송할 문구 순서').props.onPointerMove({ ...event, clientY: 450 })
  labeled(ui.render(), '발송할 문구 순서').props.onPointerUp()
  labeled(ui.render(), '발송할 문구 순서').props.onLostPointerCapture()
  assert.deepEqual(titles(ui), ['First', 'Third', 'Second'])
})

test('disabled editor cannot add, apply edits or initiate a drag', () => {
  const ui = setup(true)
  fields(ui.render(), '새 문구').props.onChange({ title: 'New', body: 'new' })
  labeled(ui.render(), '입력한 문구 추가').props.onClick()
  labeled(ui.render(), '문구 1 순서 이동').props.onPointerDown({ isPrimary: true, button: 0 })
  ui.hold()
  assert.equal(ui.changes.length, 0)
})
