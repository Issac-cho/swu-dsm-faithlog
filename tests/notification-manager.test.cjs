/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')
function load(file, imports, globals = {}) {
  const scope = { exports: {}, Intl, URL, require: name => {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    throw new Error(name)
  }, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, scope)
  return scope.exports
}
const notifications = load('src/lib/notifications.ts', {})
const helpers = load('src/lib/notification-items.ts', { './notifications': notifications })
function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
const labeled = (tree, label) => elements(tree).find(e => e.props?.['aria-label'] === label)
const button = (tree, text) => elements(tree).find(e => e.type === 'button' && e.props.children === text)
function setup(kind) {
  const pools = { manager: [], composer: [] }, saves = [], previews = []
  let component = 'manager', cursor = 0, task, fail = false
  const hooks = {
    useState(initial) {
      const slots = pools[component], i = cursor++
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
    }, useTransition: () => [false, callback => { task = callback() }],
  }
  const Manager = load('src/app/app/notifications/NotificationManager.tsx', {
    react: hooks, 'next/navigation': { useRouter: () => ({ refresh() {} }) }, 'next/link': { default: 'a' },
    '@/lib/notifications': notifications, '@/lib/notification-items': helpers,
    './item-actions': { saveNotificationItem: async value => { saves.push(value); if (fail) throw new Error('private transport failure'); return { success: true } },
      previewNotificationAudience: async (...args) => { previews.push(args); return { data: { accounts: 6, subscribed: 3, devices: 5 } } },
      controlNotificationItem: async () => ({ success: true }),
    },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/components/ui/card': Object.fromEntries(['Card', 'CardHeader', 'CardTitle', 'CardContent'].map(n => [n, 'div'])),
    '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogHeader', 'DialogTitle', 'DialogDescription'].map(n => [n, n])),
  }, { crypto: require('node:crypto'), window: { scrollTo() {} } }).default
  function root() { component = 'manager'; cursor = 0; return Manager({ kind, community: null, label: 'Test', active: true, items: [] }) }
  return { saves, previews, renderRoot: root, setFail: value => { fail = value }, render() { const element = elements(root()).find(e => e.type?.name === 'Composer'); component = 'composer'; cursor = 0; return element.type(element.props) }, flush: async () => { await task } }
}

test('operator preview does not send; final confirmation sends to the selected role audience', async () => {
  const ui = setup('operator_announcement')
  labeled(ui.render(), '알림 제목').props.onChange({ target: { value: '공지' } })
  labeled(ui.render(), '알림 본문').props.onChange({ target: { value: '내용' } })
  labeled(ui.render(), '운영자 알림 대상').props.onChange({ target: { value: 'admins' } })
  elements(ui.render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  await ui.flush()
  assert.equal(ui.saves.length, 0)
  assert.equal(ui.previews[0].join(','), 'operator_announcement,,admins')
  button(ui.render(), '발송 확정').props.onClick()
  await ui.flush()
  assert.equal(ui.saves.length, 1)
  assert.equal(ui.saves[0].audience, 'admins')
  assert.equal(ui.saves[0].mode, 'now')
})

test('legacy personal view is an archive without a free-form composer', () => {
  const ui = setup('personal')
  const tree = ui.renderRoot()
  assert.equal(elements(tree).some(e => e.type?.name === 'Composer'), false)
  assert.ok(JSON.stringify(tree).includes('이전 개인 예약 보관함'))
  assert.equal(ui.saves.length, 0)
})

test('saving a draft does not register an immediate broadcast', async () => {
  const ui = setup('operator_announcement')
  labeled(ui.render(), '알림 제목').props.onChange({ target: { value: '초안' } })
  labeled(ui.render(), '알림 본문').props.onChange({ target: { value: '나중에 발송' } })
  button(ui.render(), '초안 저장').props.onClick()
  await ui.flush()
  assert.equal(ui.saves[0].mode, 'draft')
  assert.equal(ui.previews.length, 0)
})

test('lost notification response retains composer input and reuses the same item ID on manual retry', async () => {
  const ui = setup('operator_announcement')
  ui.setFail(true)
  labeled(ui.render(), '알림 제목').props.onChange({ target: { value: '공지' } })
  labeled(ui.render(), '알림 본문').props.onChange({ target: { value: '내용' } })
  button(ui.render(), '초안 저장').props.onClick()
  await ui.flush()
  assert.equal(ui.saves.length, 1)
  assert.equal(labeled(ui.render(), '알림 제목').props.value, '공지')
  assert.equal(labeled(ui.render(), '알림 본문').props.value, '내용')
  assert.doesNotMatch(JSON.stringify(ui.render()), /private transport failure/)
  ui.setFail(false)
  button(ui.render(), '초안 저장').props.onClick()
  await ui.flush()
  assert.equal(ui.saves[1].id, ui.saves[0].id)
})
