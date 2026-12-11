/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { load, actionErrorsWithLogs, clientAction } = require('./helpers/action-errors.cjs')

test('only operation-specific business messages cross the boundary; SQL permissions stay server-side', () => {
  const logs = [], errors = actionErrorsWithLogs(logs)
  const message = '다른 일천번제 기간과 겹칠 수 없습니다.'
  assert.ok(errors.actionFailure('savePrayerCampaign', { code: 'P0001', message }).error.startsWith(message))
  const wrongOperation = errors.actionFailure('saveReflection', { code: 'P0001', message })
  assert.equal(wrongOperation.code, 'unexpected')
  for (const [code, kind] of [['42501', 'configuration'], ['23505', 'conflict'], ['23503', 'conflict'], ['08006', 'temporary']]) {
    const result = errors.actionFailure('savePrayerRecord', { code, message: 'private prayer', details: 'private memo' })
    assert.equal(result.code, kind)
    assert.equal(logs.at(-1).reference, result.reference)
    assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(logs.at(-1)), /private prayer|private memo/)
  }
  const redirect = { digest: 'NEXT_REDIRECT;replace;/app/dashboard;307;' }
  assert.throws(() => errors.actionFailure('login', redirect), error => error === redirect)
  assert.equal(errors.actionFailure('saveReflection', { code: '22P02', message: 'private invalid value' }).code, 'validation')
})

test('lost action responses produce an actionable failure without retrying or exposing transport text', async () => {
  let calls = 0
  const result = await clientAction.callAction('saveReflection', async () => { calls++; throw new Error('private transport response') })
  assert.equal(calls, 1)
  assert.match(result.error, /처리 여부/)
  assert.doesNotMatch(result.error, /private transport/)
  const redirect = { digest: 'NEXT_REDIRECT;replace;/login;307;' }
  await assert.rejects(clientAction.callAction('saveReflection', async () => { throw redirect }), error => error === redirect)
})

function actions(file, client, logs = []) {
  const refreshed = []
  const result = load(file, {
    '@/lib/action-errors': actionErrorsWithLogs(logs),
    '@/lib/community-modules-server': { moduleActionError: async () => null },
    '@/utils/supabase/server': { createClient: async () => client },
    'date-fns': require('date-fns'), 'date-fns-tz': require('date-fns-tz'),
    'next/cache': { revalidatePath: path => refreshed.push(path) },
  })
  return { ...result, refreshed }
}
const query = (result, mutations = []) => new Proxy({}, { get: (_, key) => key === 'then'
  ? (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  : (...args) => { if (['insert', 'update', 'delete', 'upsert'].includes(key)) mutations.push([key, ...args]); return query(result, mutations) } })

test('memo preflight failure cannot fall through to an insert or invalidate pages', async () => {
  const mutations = [], logs = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'member' } }, error: null }) },
    from: table => query(table === 'checklist_items' ? { data: { user_id: 'member', community_id: 'community' }, error: null }
      : { data: null, error: { code: '08006', message: 'private' } }, mutations),
  }
  const api = actions('src/app/app/checklist/actions.ts', client, logs)
  const date = require('date-fns-tz').formatInTimeZone(new Date(), 'Asia/Seoul', 'yyyy-MM-dd')
  const result = await api.updateRecordMemo('item', date, 'private memo')
  assert.equal(result.code, 'temporary')
  assert.equal(mutations.length, 0)
  assert.equal(api.refreshed.length, 0)
  assert.match(logs[0].operation, /updateRecordMemo/)
})

test('zero-row membership deletion never reports success; successful deletion invalidates once', async () => {
  let result = { data: null, error: null }
  const api = actions('src/app/app/admin/actions.ts', { from: () => query(result) })
  assert.ok((await api.removeMember('membership')).error)
  assert.equal(api.refreshed.length, 0)
  result = { data: { id: 'membership' }, error: null }
  assert.equal((await api.removeMember('membership')).success, true)
  assert.equal(api.refreshed.length, 1)
})

test('thrown write failures become referenced errors and never trigger success invalidation', async () => {
  const logs = []
  const api = actions('src/app/app/reflection/actions.ts', {
    auth: { getUser: async () => ({ data: { user: { id: 'member' } } }) },
    from: () => ({ upsert: async () => { throw new Error('fetch failed') } }),
  }, logs)
  const result = await api.saveReflection('community', '2026-12-06', 'commitment', 'private reflection')
  assert.equal(result.code, 'temporary')
  assert.equal(result.reference, logs[0].reference)
  assert.equal(api.refreshed.length, 0)
})

test('community creation uses one atomic RPC and reuses the caller request identity', async () => {
  const calls = []
  const api = actions('src/app/app/community/join/actions.ts', {
    auth: { getUser: async () => ({ data: { user: { id: 'member' } } }) },
    rpc: async (...args) => { calls.push(args); return { error: null } },
    from: () => { throw new Error('Creation must never issue independent table writes') },
  })
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  assert.equal((await api.createCommunityAction('공동체', id)).success, true)
  assert.equal((await api.createCommunityAction('공동체', id)).success, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[0][0], 'create_community_with_admin')
  assert.equal(calls[1][1].p_id, calls[0][1].p_id)
  assert.ok((await api.createCommunityAction('공동체', 'invalid')).error)
  assert.equal(calls.length, 2)
})

test('auth service failure is not misreported as signed out or insufficient permissions', async () => {
  let writes = 0
  const api = actions('src/app/app/reflection/actions.ts', {
    auth: { getUser: async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 503, message: 'fetch failed' } }) },
    from: () => { writes++; throw new Error('must not write') },
  })
  const result = await api.saveReflection('community', '2026-12-06', 'commitment', 'content')
  assert.equal(result.code, 'temporary')
  assert.equal(writes, 0)
})
