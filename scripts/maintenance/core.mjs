import { createClient } from '@supabase/supabase-js'

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function check(condition, code) {
  if (!condition) throw new Error(`CHECK_${code}`)
}

export function configuration(env) {
  const required = key => { check(!!env[key], `CONFIG_${key}`); return env[key] }
  const origin = key => {
    const url = new URL(required(key))
    check(!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash, `ORIGIN_${key}`)
    check(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)), `HTTPS_${key}`)
    return url.origin
  }
  const baseURL = origin('MAINTENANCE_TEST_URL')
  const supabaseURL = origin('MAINTENANCE_TEST_SUPABASE_URL')
  const key = required('MAINTENANCE_TEST_ANON_KEY')
  let anon = key.startsWith('sb_publishable_')
  try { anon ||= JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon' } catch { /* reject secrets and malformed keys */ }
  check(anon, 'PUBLIC_KEY_ONLY')
  check(required('MAINTENANCE_TEST_ALLOW_WRITES') === 'yes', 'WRITES_NOT_ENABLED')
  const communityId = required('MAINTENANCE_TEST_COMMUNITY_ID')
  check(uuid.test(communityId), 'COMMUNITY_UUID')
  const accounts = ['admin', 'member'].map(role => {
    const prefix = `MAINTENANCE_TEST_${role.toUpperCase()}`
    const userId = required(`${prefix}_ID`)
    check(uuid.test(userId), 'ACCOUNT_UUID')
    return { role, userId, email: required(`${prefix}_EMAIL`), password: required(`${prefix}_PASSWORD`) }
  })
  check(accounts[0].userId !== accounts[1].userId && accounts[0].email !== accounts[1].email, 'DISTINCT_ACCOUNTS')
  return { baseURL, supabaseURL, key, communityId, accounts }
}

export async function rows(query) {
  const { data, error } = await query
  check(!error, 'DATABASE_REQUEST')
  return data
}

export async function verifyMode(config, request = fetch) {
  const response = await request(`${config.baseURL}/api/maintenance`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) })
  check(response.ok && (await response.json()).mode === 'verify', 'APP_NOT_VERIFY')
}

export async function accountGuard(config, account) {
  const access = await rows(account.db.rpc('maintenance_access'))
  check(access?.mode === 'verify' && access.user_id === account.userId && access.verifier === true && access.operator === false, 'DB_VERIFY_TEST_ACCOUNT')
  const memberships = await rows(account.db.from('community_memberships').select('community_id,role').eq('user_id', account.userId))
  check(memberships?.length === 1 && memberships[0].community_id === config.communityId && memberships[0].role === account.role, 'MEMBERSHIP_OR_ROLE')
  const community = await rows(account.db.from('communities').select('name').eq('id', config.communityId).single())
  check(community?.name === 'Test', 'COMMUNITY_NOT_TEST')
  if (account.role === 'admin') {
    const members = await rows(account.db.from('community_memberships').select('user_id').eq('community_id', config.communityId))
    check(members.length === 2 && members.every(member => config.accounts.some(test => test.userId === member.user_id)), 'TEST_COMMUNITY_HAS_OTHER_MEMBERS')
  }
  const modules = await rows(account.db.from('community_modules').select('enabled_modules').eq('community_id', config.communityId).single())
  check(['checklist', 'reflection', 'cell', 'talent'].every(name => modules?.enabled_modules?.includes(name)), 'REQUIRED_MODULES')
}

export async function signIn(config, credentials) {
  const db = createClient(config.supabaseURL, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(10000) }) },
  })
  const { data, error } = await db.auth.signInWithPassword({ email: credentials.email, password: credentials.password })
  check(!error && data.user?.id === credentials.userId, 'LOGIN_IDENTITY')
  const account = { ...credentials, db }
  await accountGuard(config, account)
  return account
}

export function koreanDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export async function record(account, itemId, date) {
  return rows(account.db.from('checklist_records').select('id,completed,memo,deleted_at').eq('user_id', account.userId).eq('checklist_item_id', itemId).eq('record_date', date).maybeSingle())
}

export async function reflection(config, account, week) {
  return rows(account.db.from('weekly_reflections').select('id,commitment,review,deleted_at').eq('user_id', account.userId).eq('community_id', config.communityId).eq('week_start_date', week).maybeSingle())
}

export async function talentTotal(config, account) {
  const data = await rows(account.db.from('talent_transactions').select('amount').eq('user_id', account.userId).eq('community_id', config.communityId))
  return data.reduce((sum, row) => sum + Number(row.amount), 0)
}

export async function snapshot(config, account, date) {
  const items = await rows(account.db.from('checklist_items').select('id,name').eq('user_id', account.userId).eq('community_id', config.communityId).eq('type', 'SYSTEM').eq('is_active', true).is('deleted_at', null).in('name', ['통독', '적용']))
  check(items.length === 2 && new Set(items.map(item => item.name)).size === 2, 'SYSTEM_ITEMS')
  for (const item of items) {
    const original = await record(account, item.id, date)
    check(!original?.deleted_at, 'ARCHIVED_RECORD')
    item.original = original ? { completed: original.completed, memo: original.memo } : { completed: false, memo: null }
  }
  return { role: account.role, userId: account.userId, date, items, total: await talentTotal(config, account), week: null, reflection: null }
}

// Recovery files are local, but still bind every restored resource to the configured account/community.
export async function validateSnapshot(config, account, saved) {
  check(saved?.userId === account.userId && saved.role === account.role && /^\d{4}-\d{2}-\d{2}$/.test(saved.date), 'RECOVERY_IDENTITY')
  check(saved.items?.length === 2 && new Set(saved.items.map(item => item.id)).size === 2, 'RECOVERY_ITEMS')
  const items = await rows(account.db.from('checklist_items').select('id,name').eq('user_id', account.userId).eq('community_id', config.communityId).eq('type', 'SYSTEM').in('id', saved.items.map(item => item.id)))
  check(items.length === 2 && saved.items.every(item => items.some(row => row.id === item.id && row.name === item.name) && ['통독', '적용'].includes(item.name) && typeof item.original?.completed === 'boolean' && (item.original.memo === null || typeof item.original.memo === 'string')), 'RECOVERY_ITEM_SCOPE')
  check(!saved.week || (/^\d{4}-\d{2}-\d{2}$/.test(saved.week) && saved.reflection && ['commitment', 'review'].every(key => saved.reflection[key] === null || typeof saved.reflection[key] === 'string')), 'RECOVERY_REFLECTION')
}

export async function restoreAccount(config, account, saved) {
  await accountGuard(config, account)
  await validateSnapshot(config, account, saved)
  for (const item of saved.items) {
    const current = await record(account, item.id, saved.date)
    if (!current) continue
    check(!current.deleted_at, 'RESTORE_RECORD_ARCHIVED')
    if (current.completed !== item.original.completed) await rows(account.db.rpc('toggle_checklist_record', { p_item_id: item.id, p_date: saved.date, p_completed: item.original.completed }))
    await rows(account.db.from('checklist_records').update({ memo: item.original.memo }).eq('id', current.id).eq('user_id', account.userId).select('id').single())
    const restored = await record(account, item.id, saved.date)
    check(restored.completed === item.original.completed && restored.memo === item.original.memo, 'RESTORE_CHECKLIST')
  }
  if (saved.week) {
    const current = await reflection(config, account, saved.week)
    if (current) {
      check(!current.deleted_at, 'RESTORE_REFLECTION_ARCHIVED')
      await rows(account.db.from('weekly_reflections').update(saved.reflection).eq('id', current.id).eq('user_id', account.userId).eq('community_id', config.communityId).select('id').single())
      const restored = await reflection(config, account, saved.week)
      check(['commitment', 'review'].every(key => restored[key] === saved.reflection[key]), 'RESTORE_REFLECTION')
    }
  }
  check(await talentTotal(config, account) === saved.total, 'RESTORE_TALENT_TOTAL')
}
