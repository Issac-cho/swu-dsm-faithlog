// Disposable, loopback-only Auth/DB/UI simulation. Never loads project credentials.
import http from 'node:http'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { koreanDate } from '../scripts/maintenance/core.mjs'

const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']
const communityId = '00000000-0000-4000-8000-000000000010'
const date = koreanDate()
const sunday = new Date(`${date}T00:00:00Z`); sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay())
const week = sunday.toISOString().slice(0, 10)
const users = ids.map((id, index) => ({ id, email: `${index ? 'member' : 'admin'}@fixture.test`, role: index ? 'member' : 'admin' }))
let mode = 'verify', authCalls = 0, allowMemberInsert = false
const tables = {
  communities: [{ id: communityId, name: 'Test' }],
  community_memberships: users.map(user => ({ id: randomUUID(), user_id: user.id, community_id: communityId, role: user.role, cell_id: null })),
  community_modules: [{ community_id: communityId, enabled_modules: ['checklist', 'reflection', 'cell', 'talent'] }],
  checklist_items: users.flatMap(user => ['통독', '적용'].map(name => ({ id: randomUUID(), user_id: user.id, community_id: communityId, name, type: 'SYSTEM', is_active: true, deleted_at: null }))),
  checklist_records: [], weekly_reflections: [], cells: [], talent_transactions: [],
}
for (const item of tables.checklist_items) tables.checklist_records.push({ id: randomUUID(), user_id: item.user_id, checklist_item_id: item.id, record_date: date, completed: false, memo: null, deleted_at: null })
for (const user of users) tables.weekly_reflections.push({ id: randomUUID(), user_id: user.id, community_id: communityId, week_start_date: week, commitment: null, review: null, deleted_at: null })
const originals = structuredClone({ records: tables.checklist_records, reflections: tables.weekly_reflections })
function toggle(userId, itemId, completed) {
  const record = tables.checklist_records.find(row => row.user_id === userId && row.checklist_item_id === itemId)
  assert.ok(record)
  const delta = Number(completed) - Number(record.completed)
  record.completed = completed
  tables.talent_transactions.push({ user_id: userId, community_id: communityId, amount: delta * 5 })
}
const jwt = user => `e30.${Buffer.from(JSON.stringify({ sub: user.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.fixture`
const body = async request => { let text = ''; for await (const chunk of request) text += chunk; return text ? JSON.parse(text) : {} }
const html = content => `<!DOCTYPE html><meta charset="UTF-8"><body>${content}<script>async function action(data){const r=await fetch('/fixture/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});if(!r.ok)throw Error('fixture action');}</script></body>`
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://fixture')
    const reply = (data, status = 200, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', ...headers }); response.end(JSON.stringify(data)) }
    const page = content => { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(html(content)) }
    const user = users.find(user => request.headers.cookie?.includes(`fixture=${user.id}`))
    if (url.pathname === '/api/maintenance') return reply({ mode })
    if (url.pathname === '/auth/v1/token') {
      authCalls++
      const data = await body(request), found = users.find(user => user.email === data.email)
      assert.equal(data.password, 'fixture-password')
      assert.ok(found)
      return reply({ access_token: jwt(found), token_type: 'bearer', expires_in: 3600, refresh_token: 'fixture-refresh', user: { id: found.id, email: found.email, aud: 'authenticated', role: 'authenticated', created_at: new Date().toISOString() } })
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      let actor
      try { actor = JSON.parse(Buffer.from(request.headers.authorization.split(' ')[1].split('.')[1], 'base64url').toString()).sub } catch { /* public */ }
      assert.ok(ids.includes(actor))
      if (url.pathname.endsWith('/rpc/maintenance_access')) return reply({ mode, user_id: actor, operator: false, verifier: true })
      if (url.pathname.endsWith('/rpc/toggle_checklist_record')) { const input = await body(request); toggle(actor, input.p_item_id, input.p_completed); return reply(null) }
      const table = url.pathname.split('/').at(-1)
      assert.ok(tables[table], table)
      const match = row => [...url.searchParams].every(([key, expression]) => {
        if (['select', 'order', 'limit'].includes(key)) return true
        if (expression.startsWith('eq.')) return String(row[key]) === expression.slice(3)
        if (expression === 'is.null') return row[key] == null
        if (expression.startsWith('in.(')) return expression.slice(4, -1).split(',').map(value => value.replaceAll('"', '')).includes(String(row[key]))
        throw Error('Unexpected fixture filter')
      })
      let selected = tables[table].filter(match)
      if (request.method === 'PATCH') {
        const input = await body(request)
        assert.ok(selected.every(row => row.user_id === actor))
        for (const row of selected) Object.assign(row, input)
      } else if (request.method === 'DELETE') {
        assert.equal(users.find(user => user.id === actor).role, 'admin'); assert.equal(table, 'cells')
        tables[table] = tables[table].filter(row => !match(row))
      } else if (request.method === 'POST') {
        assert.equal(table, 'cells')
        if (actor === ids[1] && !allowMemberInsert) return reply({ code: '42501', message: 'fixture denied' }, 403)
        const input = await body(request); selected = [{ id: randomUUID(), ...input }]; tables.cells.push(...selected)
      }
      return reply(request.headers.accept?.includes('vnd.pgrst.object+json') ? selected[0] || null : selected)
    }
    if (url.pathname === '/fixture/login') {
      const input = await body(request), found = users.find(user => user.email === input.email)
      assert.ok(found); assert.equal(input.password, 'fixture-password')
      return reply({}, 200, { 'Set-Cookie': `fixture=${found.id}; Path=/; HttpOnly; SameSite=Lax` })
    }
    if (url.pathname === '/maintenance/login') return page(`<form onsubmit="event.preventDefault();fetch('/fixture/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:this.email.value,password:this.password.value})}).then(()=>location.href='/app/dashboard')"><label>이메일<input name="email"></label><label>비밀번호<input name="password" type="password"></label><button>검증 로그인</button></form>`)
    if (!user) { response.writeHead(303, { Location: '/maintenance' }); return response.end() }
    if (url.pathname === '/fixture/action') {
      const input = await body(request)
      if (input.kind === 'check') toggle(user.id, input.id, input.value)
      else if (input.kind === 'memo') tables.checklist_records.find(row => row.user_id === user.id && row.checklist_item_id === input.id).memo = input.value
      else if (input.kind === 'reflection') tables.weekly_reflections.find(row => row.user_id === user.id)[input.type] = input.value
      else {
        assert.equal(user.role, 'admin')
        if (input.kind === 'create') tables.cells.push({ id: randomUUID(), community_id: communityId, name: input.value })
        else if (input.kind === 'rename') tables.cells.find(row => row.id === input.id).name = input.value
        else if (input.kind === 'delete') tables.cells = tables.cells.filter(row => row.id !== input.id)
        else throw Error('Unexpected fixture action')
      }
      return reply({})
    }
    if (url.pathname === '/app/dashboard') return page(`<div data-maintenance-user="${user.id}" data-maintenance-community="${communityId}" data-maintenance-role="${user.role}" data-maintenance-supabase="${origin}"><p>서비스 점검 · 기능 검증 중입니다.</p></div>`)
    if (url.pathname === '/app/checklist') return page(tables.checklist_items.filter(item => item.user_id === user.id).map(item => {
      const record = tables.checklist_records.find(record => record.checklist_item_id === item.id)
      return `<input type="checkbox" aria-label="${item.name}" id="${item.id}" ${record.completed ? 'checked' : ''} onchange="action({kind:'check',id:this.id,value:this.checked})"><input aria-label="${item.name} 메모" value="${record.memo || ''}" onblur="action({kind:'memo',id:'${item.id}',value:this.value})">`
    }).join(''))
    if (url.pathname === '/app/reflection') {
      const record = tables.weekly_reflections.find(row => row.user_id === user.id)
      return page(`<p>${week.replace(/(\d+)-(\d+)-(\d+)/, '$1년 $2월 $3일')} 시작 주간</p>` + ['commitment', 'review'].map((type, index) => `<div><textarea aria-label="${index ? '주간 평가' : '주간 다짐'}">${record[type] || ''}</textarea><button onclick="action({kind:'reflection',type:'${type}',value:this.parentElement.querySelector('textarea').value})">저장하기</button></div>`).join(''))
    }
    if (url.pathname === '/app/admin') {
      if (user.role !== 'admin') return page('<p>관리자 권한이 없습니다.</p>')
      return page(`<form onsubmit="event.preventDefault();window.action({kind:'create',value:this.elements.namedItem('name').value}).then(()=>location.reload())"><input type="hidden" name="communityId" value="${communityId}"><input name="name" aria-label="새로운 셀 이름"><button>추가</button></form><ul>` + tables.cells.map(cell => `<li>${url.searchParams.get('edit') === cell.id
        ? `<input value="${cell.name}"><button aria-label="${cell.name} 이름 저장" onclick="action({kind:'rename',id:'${cell.id}',value:this.parentElement.querySelector('input').value}).then(()=>location.href='/app/admin?group=people&task=cells')">저장</button>`
        : `<span>${cell.name}</span><button title="이름 수정" onclick="location.href='/app/admin?group=people&task=cells&edit=${cell.id}'">수정</button><button title="셀 삭제" onclick="if(confirm('delete fixture?'))action({kind:'delete',id:'${cell.id}'}).then(()=>location.reload())">삭제</button>`}</li>`).join('') + '</ul>')
    }
    throw Error('Unexpected fixture URL')
  } catch (error) { console.error('Local fixture failure:', error); response.writeHead(500); response.end('fixture failure') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const workspace = resolve('.maintenance-results', `local-fixture-${randomUUID()}`)
await mkdir(workspace, { recursive: true })
const env = { ...process.env, MAINTENANCE_TEST_URL: origin, MAINTENANCE_TEST_SUPABASE_URL: origin, MAINTENANCE_TEST_ANON_KEY: 'sb_publishable_fixture', MAINTENANCE_TEST_ALLOW_WRITES: 'yes', MAINTENANCE_TEST_COMMUNITY_ID: communityId }
for (const user of users) { const prefix = `MAINTENANCE_TEST_${user.role.toUpperCase()}`; env[`${prefix}_ID`] = user.id; env[`${prefix}_EMAIL`] = user.email; env[`${prefix}_PASSWORD`] = 'fixture-password' }
async function run(argument) {
  const child = spawn(process.execPath, [resolve('scripts/maintenance-smoke.mjs'), ...argument ? [argument] : []], { cwd: workspace, env, windowsHide: true })
  let output = ''; child.stdout.on('data', value => { output += value }); child.stderr.on('data', value => { output += value })
  const timer = setTimeout(() => child.kill(), 120000)
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) }); clearTimeout(timer)
  return { code, output }
}
try {
  const normal = await run()
  assert.equal(normal.code, 0, normal.output)
  assert.deepEqual(tables.checklist_records, originals.records)
  assert.deepEqual(tables.weekly_reflections, originals.reflections)
  assert.equal(tables.cells.length, 0)
  assert.equal(tables.talent_transactions.reduce((sum, row) => sum + row.amount, 0), 0)
  console.log(normal.output)
  allowMemberInsert = true
  const failed = await run()
  assert.equal(failed.code, 1)
  assert.match(failed.output, /CHECK_MEMBER_CELL_WRITE_ALLOWED/)
  assert.deepEqual(tables.checklist_records, originals.records)
  assert.deepEqual(tables.weekly_reflections, originals.reflections)
  assert.equal(tables.cells.length, 0)
  const pending = await run(); assert.equal(pending.code, 1); assert.match(pending.output, /CHECK_PENDING_RECOVERY/)
  const folders = await readdir(`${workspace}/.maintenance-results`, { withFileTypes: true })
  let recoveryId
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    try { if (!JSON.parse(await readFile(`${workspace}/.maintenance-results/${folder.name}/recovery.json`, 'utf8')).restored) recoveryId = folder.name } catch { /* read-only failures have no journal */ }
  }
  assert.ok(recoveryId)
  const recovered = await run(`--restore=${recoveryId}`)
  assert.equal(recovered.code, 0, recovered.output)
  assert.equal(JSON.parse(await readFile(`${workspace}/.maintenance-results/${recoveryId}/recovery.json`, 'utf8')).restored, true)
  assert.equal(JSON.parse(await readFile(`${workspace}/.maintenance-results/${recoveryId}/report.json`, 'utf8')).passed, false)
  mode = 'locked'; const calls = authCalls
  const blocked = await run(); assert.equal(blocked.code, 1); assert.equal(authCalls, calls)
  for (const directory of await readdir(`${workspace}/.maintenance-results`, { withFileTypes: true })) {
    if (!directory.isDirectory()) continue
    const report = await readFile(`${workspace}/.maintenance-results/${directory.name}/report.json`, 'utf8')
    assert.ok(!report.includes('fixture-password') && !report.includes('access_token'))
  }
  console.log('PASS local simulation: both roles, writes, restoration, permission failure, recovery-only retry, locked refusal, redacted reports')
} finally { await new Promise(resolve => server.close(resolve)) }
