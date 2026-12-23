/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')
function load(file, imports = {}, globals = {}) {
  const context = { exports: {}, Date, Response, ...globals, require(name) {
    if (name === '@/lib/action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === '@/lib/contact-action') return require('./helpers/action-errors.cjs').load('src/lib/contact-action.ts', {
      '@/utils/supabase/server': imports['@/utils/supabase/server'], './action-errors': actionErrors,
    })
    if (name === '@/components/ReauthenticationNotice') return { default: 'ReauthenticationNotice' }
    if (name === '@/lib/job-diagnostics') return { observeJob: (_operation, run) => run() }
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    if (name === '@/lib/maintenance-job') return require('./helpers/maintenance.cjs').job
    if (name === '@/lib/error-alerts-server') return { errorAlertCronAuthorized: request => request.headers.get('authorization') === 'Bearer test-secret', runErrorAlerts: async () => ({ processed: 0, failed: false, enabled: false }) }
    throw new Error(name)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, context)
  return context.exports
}
const helpers = load('src/lib/operator-contact.ts')
const id = '10000000-0000-4000-8000-000000000001'
test('contact validation rejects blanks, forged types and excessive text', () => {
  assert.equal(helpers.validContactText('문의', '내용', 5000), true)
  for (const [title, body] of [[' ', 'body'], ['title', ' '], [null, 'body'], ['x'.repeat(101), 'body'], ['title', 'x'.repeat(5001)]]) {
    assert.equal(helpers.validContactText(title, body, 5000), false)
  }
  assert.equal(helpers.validContactText('🙏'.repeat(100), 'body', 5000), true)
})
test('contact actions validate before RPC and send only title/body plus request id', async () => {
  const calls = []
  const actions = load('src/app/app/contact/actions.ts', {
    '@/lib/operator-contact': helpers,
    '@/lib/notification-items': { validUuid: value => value === id },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id } }, error: null }) }, rpc: async (name, args) => { calls.push([name, args]); return { error: null } } }) },
    'next/cache': { revalidatePath() {} },
  })
  assert.ok((await actions.submitInquiry('forged', 'title', 'body')).error)
  assert.ok((await actions.submitInquiry(id, ' ', 'body')).error)
  assert.ok((await actions.savePost(id, 'bad-kind', 'title', 'body', 'published')).error)
  assert.ok((await actions.setContactPreference('yes')).error)
  assert.equal(calls.length, 0)
  assert.ok((await actions.submitInquiry(id, ' title ', ' body ')).success)
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['submit_operator_inquiry', { p_id: id, p_title: 'title', p_body: 'body' }]])
})
for (const routeFile of ['src/app/api/cron/operator-contact/route.ts', 'src/app/api/cron/notifications/route.ts']) test(`${routeFile} authenticates and pushes the unread summary`, async () => {
  const payloads = [], calls = []
  let claimed = false
  const route = load(routeFile, {
    'node:crypto': require('node:crypto'),
    '@/lib/notifications': { notificationPath: () => '/app/dashboard' },
    '@/lib/notifications-server': {
      pushConfigured: () => true, pushFailure: () => ({ result: 'failed', code: '400' }),
      notificationAdmin: () => ({ rpc: async (name, args) => {
        calls.push([name, args])
        if (name === 'claim_operator_digest' && !claimed) { claimed = true; return { data: { id, token: id, unread: 7, endpoint: 'endpoint', keys: {}, expires_at: new Date(Date.now() + 60000).toISOString() } } }
        return { data: null, error: null }
      } }),
      sendPush: async (_, payload) => payloads.push(payload),
    },
  }, { process: { env: { CRON_SECRET: 'test-secret' } } })
  assert.equal((await route.GET(new Request('https://test/cron'))).status, 401)
  assert.equal(calls.length, 0)
  const response = await route.GET(new Request('https://test/cron', { headers: { authorization: 'Bearer test-secret' } }))
  assert.equal(response.status, 200)
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].body, '안 읽은 문의가 7건 있습니다.')
  assert.equal(payloads[0].url, '/app/operator/contact?tab=inquiries')
  assert.equal(calls.filter(([name]) => name === 'finish_operator_digest').length, 1)
})

test('default deployment config uses only daily Vercel cron jobs for Hobby', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  for (const cron of config.crons) assert.match(cron.schedule, /^\d+ \d+ \* \* \*$/)
  assert.equal(config.crons.some(cron => cron.path === '/api/cron/operator-contact'), false)
})

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  return tree && typeof tree === 'object' ? [tree, ...elements(tree.props?.children)] : []
}
test('inquiry popup preserves failed input and request identity, clears only on success', async () => {
  const slots = [], refs = [], sends = []
  let cursor = 0, refCursor = 0, task, fail = true
  const Board = load('src/app/app/contact/ContactBoard.tsx', {
    react: {
      useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }] },
      useRef(initial) { const i = refCursor++; return refs[i] ||= { current: initial } },
      useTransition: () => [false, callback => { task = callback() }],
    },
    'next/link': { default: 'a' }, 'lucide-react': { Bell: 'bell', Plus: 'plus' },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogTitle', 'DialogDescription'].map(name => [name, name])),
    '@/lib/operator-contact': helpers,
    '@/components/PostUnreadProvider': { usePostUnread: () => ({ count: 0, unreadIds: [], refresh() {} }) },
    './PostReadReceipt': { default: () => null },
    './actions': {
      contactPosts: async () => ({ data: [] }), contactPost: async () => ({ data: null }),
      submitInquiry: async (...args) => { sends.push(args); if (fail) throw new Error('private transport error'); return { success: true } },
    },
  }, { crypto: require('node:crypto'), window: { confirm: () => false } }).default
  function render() { cursor = 0; refCursor = 0; return Board({ initial: [], initialError: '' }) }
  elements(render()).find(e => e.props?.['aria-label'] === '운영자에게 문의 또는 버그 제보').props.onClick()
  elements(render()).find(e => e.type === 'input').props.onChange({ target: { value: '버그' } })
  elements(render()).find(e => e.type === 'textarea').props.onChange({ target: { value: '화면에 오류가 있어요' } })
  elements(render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  await task
  assert.equal(elements(render()).find(e => e.type === 'textarea').props.value, '화면에 오류가 있어요')
  assert.doesNotMatch(JSON.stringify(render()), /private transport error/)
  const popup = elements(render()).filter(e => e.type === 'Dialog')[1]
  popup.props.onOpenChange(false)
  assert.equal(elements(render()).filter(e => e.type === 'Dialog')[1].props.open, true)
  fail = false
  elements(render()).find(e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  await task
  assert.equal(sends[0][0], sends[1][0])
  assert.equal(elements(render()).filter(e => e.type === 'Dialog')[1].props.open, false)
  assert.equal(elements(render()).find(e => e.type === 'textarea').props.value, '')
})
