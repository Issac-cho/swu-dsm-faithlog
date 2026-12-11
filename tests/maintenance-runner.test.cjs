/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = () => import('../scripts/maintenance/core.mjs')
const communityId = '00000000-0000-4000-8000-000000000010'
const userId = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
function environment() {
  return { MAINTENANCE_TEST_URL: 'https://app.example', MAINTENANCE_TEST_SUPABASE_URL: 'https://db.example', MAINTENANCE_TEST_ANON_KEY: 'sb_publishable_fixture', MAINTENANCE_TEST_ALLOW_WRITES: 'yes', MAINTENANCE_TEST_COMMUNITY_ID: communityId,
    MAINTENANCE_TEST_ADMIN_ID: userId, MAINTENANCE_TEST_ADMIN_EMAIL: 'admin@example.test', MAINTENANCE_TEST_ADMIN_PASSWORD: 'fixture-admin',
    MAINTENANCE_TEST_MEMBER_ID: otherId, MAINTENANCE_TEST_MEMBER_EMAIL: 'member@example.test', MAINTENANCE_TEST_MEMBER_PASSWORD: 'fixture-member' }
}

test('runner requires explicit distinct accounts, Test UUID, public key, safe origins and write acknowledgement', async () => {
  const { configuration } = await load()
  assert.equal(configuration(environment()).accounts.length, 2)
  for (const change of [
    { MAINTENANCE_TEST_ADMIN_PASSWORD: '' }, { MAINTENANCE_TEST_COMMUNITY_ID: 'Test' }, { MAINTENANCE_TEST_ALLOW_WRITES: 'no' },
    { MAINTENANCE_TEST_MEMBER_ID: userId }, { MAINTENANCE_TEST_MEMBER_EMAIL: 'admin@example.test' },
    { MAINTENANCE_TEST_URL: 'http://external.example' }, { MAINTENANCE_TEST_URL: 'https://user:secret@app.example' },
    { MAINTENANCE_TEST_URL: 'https://app.example/path' }, { MAINTENANCE_TEST_ANON_KEY: 'sb_secret_fixture' },
    { MAINTENANCE_TEST_ANON_KEY: `a.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.b` },
  ]) assert.throws(() => configuration({ ...environment(), ...change }))
})

test('runner stops when status is off/locked/unavailable and dates follow Korea across UTC midnight', async () => {
  const { verifyMode, koreanDate } = await load()
  for (const mode of ['off', 'locked', undefined]) await assert.rejects(verifyMode({ baseURL: 'https://app.example' }, async () => Response.json({ mode })))
  await assert.rejects(verifyMode({ baseURL: 'https://app.example' }, async () => new Response(null, { status: 503 })))
  await verifyMode({ baseURL: 'https://app.example' }, async () => Response.json({ mode: 'verify' }))
  assert.equal(koreanDate(new Date('2026-12-11T16:00:00Z')), '2026-12-12')
})

function database() {
  const tables = {
    community_memberships: [{ user_id: userId, community_id: communityId, role: 'admin' }, { user_id: otherId, community_id: communityId, role: 'member' }],
    communities: [{ id: communityId, name: 'Test' }], community_modules: [{ community_id: communityId, enabled_modules: ['checklist', 'reflection', 'cell', 'talent'] }],
    checklist_items: [{ id: 'reading', user_id: userId, community_id: communityId, type: 'SYSTEM', name: '통독', is_active: true, deleted_at: null }, { id: 'application', user_id: userId, community_id: communityId, type: 'SYSTEM', name: '적용', is_active: true, deleted_at: null }],
    checklist_records: [{ id: 'r1', user_id: userId, checklist_item_id: 'reading', record_date: '2026-12-12', completed: true, memo: 'old', deleted_at: null }],
    weekly_reflections: [{ id: 'w1', user_id: userId, community_id: communityId, week_start_date: '2026-12-06', commitment: 'old c', review: null, deleted_at: null }],
    talent_transactions: [{ user_id: userId, community_id: communityId, amount: 5 }],
  }
  let mode = 'verify'
  const writes = []
  const db = { from: table => {
    let filters = [], update, single = false
    const query = {
      select: () => query, eq: (key, value) => { filters.push(row => row[key] === value); return query },
      is: (key, value) => { filters.push(row => row[key] === value); return query }, in: (key, values) => { filters.push(row => values.includes(row[key])); return query },
      update: value => { update = value; return query }, single: () => { single = true; return query }, maybeSingle: () => { single = true; return query },
      then: (resolve, reject) => Promise.resolve().then(() => {
        const selected = tables[table].filter(row => filters.every(filter => filter(row)))
        if (update) { writes.push(table); for (const row of selected) Object.assign(row, update) }
        return { data: structuredClone(single ? selected[0] || null : selected), error: null }
      }).then(resolve, reject),
    }; return query
  }, rpc: async (name, args) => {
    if (name === 'maintenance_access') return { data: { mode, user_id: userId, verifier: true, operator: false } }
    assert.equal(name, 'toggle_checklist_record'); writes.push(name)
    const record = tables.checklist_records.find(row => row.checklist_item_id === args.p_item_id)
    const delta = Number(args.p_completed) - Number(record.completed)
    record.completed = args.p_completed
    tables.talent_transactions.push({ user_id: userId, community_id: communityId, amount: delta * 5 })
    return { data: null, error: null }
  } }
  return { tables, db, writes, setMode: value => { mode = value } }
}

test('runner verifies current admission, exact membership/role, Test name and isolated community', async () => {
  const { configuration, accountGuard } = await load()
  const config = configuration(environment()), fixture = database(), account = { role: 'admin', userId, db: fixture.db }
  await accountGuard(config, account)
  fixture.setMode('locked'); await assert.rejects(accountGuard(config, account)); fixture.setMode('verify')
  fixture.tables.communities[0].name = 'Real'; await assert.rejects(accountGuard(config, account)); fixture.tables.communities[0].name = 'Test'
  fixture.tables.community_memberships.push({ user_id: 'unexpected', community_id: communityId, role: 'member' }); await assert.rejects(accountGuard(config, account))
  assert.equal(fixture.writes.length, 0)
})

test('restoration binds item ownership, reverses talent through RPC, restores text and never deletes records', async () => {
  const { configuration, snapshot, restoreAccount } = await load()
  const config = configuration(environment()), fixture = database(), account = { role: 'admin', userId, db: fixture.db }
  const saved = await snapshot(config, account, '2026-12-12')
  saved.week = '2026-12-06'; saved.reflection = { commitment: 'old c', review: null }
  fixture.tables.checklist_records[0].completed = false
  fixture.tables.checklist_records[0].memo = 'new'
  fixture.tables.talent_transactions[0].amount = 0
  fixture.tables.weekly_reflections[0].commitment = 'new'
  await restoreAccount(config, account, saved)
  assert.equal(fixture.tables.checklist_records[0].completed, true)
  assert.equal(fixture.tables.checklist_records[0].memo, 'old')
  assert.equal(fixture.tables.weekly_reflections[0].commitment, 'old c')
  assert.ok(fixture.writes.includes('toggle_checklist_record'))
  const changed = structuredClone(saved); changed.items[0].id = 'foreign-item'
  fixture.writes.length = 0
  await assert.rejects(restoreAccount(config, account, changed))
  assert.equal(fixture.writes.length, 0)
  fixture.setMode('locked'); await assert.rejects(restoreAccount(config, account, saved)); assert.equal(fixture.writes.length, 0)
})
