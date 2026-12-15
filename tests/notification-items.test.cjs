/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')
function load(file, imports = {}, globals = {}) {
  const context = { exports: {}, Intl, URL, Response, require(name) {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/community-closure-server') return { closureStatus: async () => null }
    if (name === '@/lib/community-closure') return { closureFrozen: () => false }
    if (name === '@/lib/client-action') return clientAction
    if (name === '@/lib/job-diagnostics') return { observeJob: (_operation, run) => run() }
    if (name === 'react/jsx-runtime') return require(name)
    if (Object.hasOwn(imports, name)) return imports[name]
    if (name === '@/lib/error-alerts-server') return { errorAlertCronAuthorized: request => request.headers.get('authorization') === 'Bearer secret', runErrorAlerts: async () => ({ processed: 0, failed: false, enabled: false }) }
    if (name === '@/lib/maintenance-job') return require('./helpers/maintenance.cjs').job
    throw new Error(name)
  }, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, context)
  return context.exports
}
const notifications = load('src/lib/notifications.ts')
const helpers = load('src/lib/notification-items.ts', { './notifications': notifications })
const id = '10000000-0000-0000-0000-000000000001'
const community = '00000000-0000-0000-0000-000000000001'
const valid = { id, kind: 'personal', community: null, title: 'Reminder', body: 'Hello', audience: 'self',
  when: '2030-01-01T21:00:00.000Z', repeat: 3, end: null, mode: 'schedule' }

test('kinds, scope, audience, dates and personal cadence are validated before writes', () => {
  assert.ok(helpers.validNotificationInput(valid))
  const cases = [{ id: 'not-uuid' }, { kind: 'unknown' }, { community }, { audience: 'all' }, { when: null },
    { when: 'tomorrow' }, { repeat: 4 }, { repeat: '3' }, { end: '2030-02-30' }, { title: ' ' }, { body: 'x'.repeat(161) }, { mode: 'now' }]
  for (const patch of cases) assert.equal(helpers.validNotificationInput({ ...valid, ...patch }), false, JSON.stringify(patch))
  assert.ok(helpers.validNotificationInput({ ...valid, kind: 'community_announcement', community, audience: 'community', repeat: null, mode: 'now', when: null }))
  assert.ok(helpers.validNotificationInput({ ...valid, kind: 'operator_announcement', audience: 'admins', repeat: null, mode: 'now', when: null }))
  assert.equal(helpers.validNotificationInput({ ...valid, kind: 'operator_announcement', audience: 'community', repeat: null }), false)
})

test('Korean time conversion and next occurrence preserve midnight and future anchors', () => {
  assert.equal(helpers.koreanInputTime('2030-01-01T14:00:00.000Z'), '2030-01-01T23:00')
  const item = { state: 'scheduled', scheduled_at: '2030-01-01T14:00:00.000Z', next_run_at: null, repeat_hours: 3, end_date: null }
  assert.equal(helpers.personalNextRun(item, Date.parse('2030-01-01T14:30:00.000Z')), '2030-01-01T17:00:00.000Z')
  assert.equal(helpers.personalNextRun(item, Date.parse('2029-12-31T00:00:00.000Z')), item.scheduled_at)
  assert.equal(helpers.personalNextRun({ ...item, state: 'paused' }), null)
  assert.equal(helpers.personalNextRun({ ...item, end_date: '2030-01-01' }, Date.parse('2030-01-01T14:30:00.000Z')), null)
})

test('actions preserve database authorization, reject forged requests and never refresh on errors', async () => {
  const writes = [], refreshes = []; let fail = false
  const actions = load('src/app/app/notifications/item-actions.ts', {
    '@/lib/notification-items': helpers,
    '@/utils/supabase/server': { createClient: async () => ({ rpc: async (name, args) => {
      writes.push([name, args]); return { data: id, error: fail ? { message: 'private details' } : null }
    } }) }, 'next/cache': { revalidatePath: path => refreshes.push(path) },
  })
  assert.ok((await actions.saveNotificationItem({})).error)
  assert.ok((await actions.controlNotificationItem(id, 'forged')).error)
  assert.ok((await actions.previewNotificationAudience('operator_announcement', community, 'all')).error)
  assert.ok((await actions.setExtraNotificationPreference('personal', community, true)).error)
  assert.equal(writes.length, 0)
  assert.ok((await actions.saveNotificationItem(valid)).error)
  assert.equal(writes.length, 0)
  const announcement = { ...valid, kind: 'operator_announcement', audience: 'all', repeat: null }
  assert.ok((await actions.saveNotificationItem(announcement)).success)
  assert.equal(writes[0][0], 'save_notification_item')
  assert.equal(writes[0][1].p_repeat, null)
  const refreshed = refreshes.length
  fail = true
  const error = await actions.saveNotificationItem(announcement)
  assert.ok(error.error)
  assert.equal(error.error.includes('private details'), false)
  assert.equal(refreshes.length, refreshed)
})

test('cron reserves independent work lanes and links new kinds to protected detail routes', async () => {
  const claims = [], payloads = [], finish = [], generated = new Set()
  const route = load('src/app/api/cron/notifications/route.ts', {
    'node:crypto': require('node:crypto'), '@/lib/notifications': notifications,
    '@/lib/notifications-server': { pushConfigured: () => true, pushFailure: () => ({ result: 'failed', code: '400' }),
      notificationAdmin: () => ({ rpc: async (name, args) => {
        if (name === 'claim_notification_type') {
          claims.push(args.p_kind)
          if (generated.has(args.p_kind)) return { data: null }
          generated.add(args.p_kind)
          return { data: { id, token: 'token', endpoint: 'https://web.push.apple.com/a', keys: {},
            title: 'Message', body: 'test', round: args.p_kind, label: 'Label', item: ['community_announcement', 'operator_announcement'].includes(args.p_kind) ? id : null,
            event: ['checklist_reminder', 'cell_competition'].includes(args.p_kind) ? id : null,
            campaign: id, expires_at: new Date(Date.now() + 60000).toISOString() } }
        }
        if (name === 'closure_delivery_allowed') return { data: true, error: null }
        if (name === 'finish_notification_delivery') finish.push(args)
        return { error: null }
      } }), sendPush: async (_, payload) => payloads.push(payload),
    },
  }, { process: { env: { CRON_SECRET: 'secret' } } })
  const response = await route.GET(new Request('https://test.local/api/cron/notifications', { headers: { authorization: 'Bearer secret' } }))
  assert.equal(response.status, 200)
  assert.equal(new Set(claims).size, 5)
  assert.equal(finish.length, 5)
  assert.equal(payloads.filter(p => p.url.includes('?item=')).length, 2)
  assert.equal(payloads.filter(p => p.url.includes('?event=')).length, 2)
  assert.equal(payloads.filter(p => p.url.includes('?campaign=')).length, 1)
})

test('management page requires authentication and does not treat a permission failure as an empty list', async () => {
  let auth = false, deny = false
  const page = load('src/app/app/notifications/manage/page.tsx', {
    'next/navigation': { redirect(path) { throw new Error(`redirect:${path}`) } }, '@/lib/notification-items': helpers,
    '../NotificationManager': { default: 'NotificationManager' },
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: auth ? { id } : null } }) },
      rpc: async () => ({ data: { label: '내 알림', active: true, items: [] }, error: deny ? {} : null }),
    }) },
  }).default
  await assert.rejects(page({ searchParams: Promise.resolve({ kind: 'personal' }) }), /redirect:\/login/)
  auth = true
  assert.equal((await page({ searchParams: Promise.resolve({ kind: 'personal' }) })).type, 'NotificationManager')
  deny = true
  assert.notEqual((await page({ searchParams: Promise.resolve({ kind: 'personal' }) })).type, 'NotificationManager')
})
