/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, actionErrors } = require('./helpers/action-errors.cjs')
const helpers = load('src/lib/post-unread.ts')
const userA = '10000000-0000-4000-8000-000000000001', userB = '10000000-0000-4000-8000-000000000002'
const postA = '20000000-0000-4000-8000-000000000001', postB = '20000000-0000-4000-8000-000000000002'
const state = (userId = userA, unreadIds = [postA, postB]) => ({ userId, count: unreadIds.length, unreadIds })
const tick = () => new Promise(resolve => setImmediate(resolve))

function setup() {
  const requests = []
  const { createPostUnreadStore } = load('src/lib/post-unread-store.ts', { './post-unread': helpers }, [], { AbortController, setTimeout, clearTimeout })
  const store = createPostUnreadStore(userA, (url, init) => new Promise(resolve => requests.push({ url, init, resolve })))
  return { store, requests }
}

test('badge formats 99+ but validates the exact count and identifiers', () => {
  assert.equal(helpers.unreadBadgeLabel(99), '99')
  assert.equal(helpers.unreadBadgeLabel(100), '99+')
  assert.ok(helpers.isPostUnreadStatus(state()))
  for (const value of [{ ...state(), count: -1 }, { ...state(), count: 5 }, state(userA, [postA, postA]), state('forged')]) assert.equal(helpers.isPostUnreadStatus(value), false)
})

test('shared status coalesces calls and read acknowledgement uses canonical server totals', async () => {
  const { store, requests } = setup()
  const first = store.refresh(true), same = store.refresh(true)
  assert.equal(first, same); assert.equal(requests.length, 1)
  requests[0].resolve(Response.json(state())); await first
  const read = store.markRead(postA)
  assert.equal(store.markRead(postA), read)
  assert.equal(store.getSnapshot().count, 2) // No optimistic decrement.
  requests[1].resolve(Response.json(state(userA, [postB]))); assert.equal(await read, true)
  assert.equal(store.getSnapshot().count, 1)
  assert.deepEqual(JSON.parse(requests[1].init.body), { postId: postA })
  requests[2].resolve(Response.json(state(userA, [postB]))); await tick()
})

test('stale polling and previous-account responses cannot overwrite read or account changes', async () => {
  const { store, requests } = setup()
  const old = store.refresh(true)
  const read = store.markRead(postA)
  requests[1].resolve(Response.json(state(userA, [postB]))); await read
  requests[0].resolve(Response.json(state())); await old
  assert.equal(store.getSnapshot().count, 1)
  store.setUser(null); assert.equal(store.getSnapshot().count, null)
  store.setUser(userB)
  requests[2].resolve(Response.json(state(userA, [postB]))); await tick()
  assert.equal(store.getSnapshot().userId, userB); assert.equal(store.getSnapshot().count, null)
  const next = store.refresh(true); requests[3].resolve(Response.json(state(userB, []))); await next
  assert.equal(store.getSnapshot().count, 0)
})

test('failed reads preserve the last count, unknown is never zero, and background retries back off', async () => {
  const { store, requests } = setup()
  let work = store.refresh(true); requests[0].resolve(Response.json(state())); await work
  work = store.refresh(true); requests[1].resolve(new Response(null, { status: 503 })); await work
  assert.equal(store.getSnapshot().count, 2); assert.equal(store.getSnapshot().error, true)
  await store.refresh(); assert.equal(requests.length, 2)
  work = store.markRead(postA); requests[2].resolve(new Response(null, { status: 503 })); assert.equal(await work, false)
  assert.equal(store.getSnapshot().count, 2)
  requests[3].resolve(new Response(null, { status: 503 })); await tick()
  store.setUser(userB)
  work = store.refresh(true); requests[4].resolve(new Response(null, { status: 503 })); await work
  assert.equal(store.getSnapshot().count, null)
})

test('different posts acknowledged out of order converge on the final database count', async () => {
  const { store, requests } = setup()
  const initial = store.refresh(true); requests[0].resolve(Response.json(state())); await initial
  const first = store.markRead(postA), second = store.markRead(postB)
  requests[2].resolve(Response.json(state(userA, [postA]))); await second
  requests[1].resolve(Response.json(state(userA, []))); await first
  assert.equal(requests.length, 4) // One reconciliation after both acknowledgements finish.
  requests[3].resolve(Response.json(state(userA, []))); await tick()
  assert.equal(store.getSnapshot().count, 0)
})

test('effect cleanup and remount can refetch immediately rather than leaving an aborted first load blank', async () => {
  const { store, requests } = setup()
  const old = store.refresh()
  store.stop(); store.start()
  const fresh = store.refresh()
  assert.equal(requests.length, 2)
  requests[1].resolve(Response.json(state())); await fresh
  requests[0].resolve(Response.json(state(userA, []))); await old
  assert.equal(store.getSnapshot().count, 2)
})

test('network deadlines release stuck polling and keep lost write responses retryable', async () => {
  const deadlines = []
  const { createPostUnreadStore } = load('src/lib/post-unread-store.ts', { './post-unread': helpers }, [], {
    AbortController, setTimeout: callback => { deadlines.push(callback); return deadlines.length }, clearTimeout() {},
  })
  const store = createPostUnreadStore(userA, (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('deadline')))
  }))
  const first = store.refresh(true); deadlines[0](); await first
  assert.equal(store.getSnapshot().error, true); assert.equal(store.getSnapshot().count, null)
  const write = store.markRead(postA); deadlines[1](); assert.equal(await write, false)
  store.stop()
})

test('status API authenticates, rejects foreign-origin or forged identity writes, and never returns raw DB errors', async () => {
  let signedIn = true, failure = false
  const calls = []
  const api = load('src/app/api/operator-posts/unread/route.ts', {
    '@/lib/notification-items': { validUuid: value => [postA, postB].includes(value) },
    '@/lib/action-errors': actionErrors,
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn ? { id: userA } : null } }) },
      rpc: async (name, args) => { calls.push([name, args]); return failure ? { error: { code: '42501', message: 'private SQL table details' } } : { data: state() } },
    }) },
  }, [], { Response, URL })
  const send = (origin, body) => api.POST(new Request('https://example.test/api/operator-posts/unread', { method: 'POST', headers: { origin }, body: JSON.stringify(body) }))
  assert.equal((await send('https://evil.test', { postId: postA })).status, 403)
  assert.equal((await send('https://example.test', { postId: postA, userId: userB })).status, 400)
  assert.equal(calls.length, 0)
  signedIn = false; assert.equal((await api.GET()).status, 401)
  signedIn = true; assert.equal((await send('https://example.test', { postId: postA })).status, 200)
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['mark_operator_post_read', { p_post: postA }])
  failure = true; const result = await api.GET()
  assert.equal(result.status, 503); assert.match(result.headers.get('cache-control'), /no-store/)
  assert.doesNotMatch(await result.text(), /private SQL|42501/)
})

test('detail receipt waits for visibility, retries a failed write, and a list fetch never acknowledges a post', async () => {
  let visibility = 'hidden', visibilityHandler, effect, cleanup, status, calls = 0
  const hooks = {
    useState(initial) { status ??= initial; return [status, value => { status = value }] },
    useEffect(callback) { effect = callback },
  }
  const Receipt = load('src/app/app/contact/PostReadReceipt.tsx', {
    react: hooks, 'react/jsx-runtime': require('react/jsx-runtime'), '@/components/ui/button': { Button: 'button' },
    '@/components/PostUnreadProvider': { usePostUnread: () => ({ markRead: async () => { calls++; return calls > 1 } }) },
  }, [], { document: { get visibilityState() { return visibility }, addEventListener: (_, handler) => { visibilityHandler = handler }, removeEventListener() {} } }).default
  Receipt({ postId: postA }); assert.equal(calls, 0); cleanup = effect()
  assert.equal(calls, 0)
  visibility = 'visible'; visibilityHandler(); await tick()
  assert.equal(calls, 1); assert.equal(status, 'failed')
  const tree = Receipt({ postId: postA }); tree.props.children[1].props.onClick(); await tick()
  assert.equal(calls, 2); assert.equal(status, 'saved'); cleanup()
})
