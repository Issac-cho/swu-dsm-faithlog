/* eslint-disable @typescript-eslint/no-require-imports */
// Production build smoke check. Locked mode never contacts Auth/DB. No real credentials are used here.
const { spawn } = require('node:child_process')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const port = 3107
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], {
  windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
    MAINTENANCE_MODE: 'locked', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-fixture', SUPABASE_SERVICE_ROLE_KEY: '', CRON_SECRET: 'local-fixture',
  },
})
let output = ''
server.stdout.on('data', chunk => { output += chunk })
server.stderr.on('data', chunk => { output += chunk })
async function check() {
  let ready = false
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${origin}/api/maintenance`, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break } } catch { /* startup */ }
    await delay(250)
  }
  assert.ok(ready, 'Local production server did not start')
  for (const [path, status] of [['/maintenance',503], ['/maintenance/login',303], ['/app/dashboard',303], ['/login',303], ['/signup',303], ['/auth/callback?code=fake',303], ['/api/operator-posts/unread',503], ['/api/notifications/device',503], ['/api/analytics',503], ['/api/errors',503]]) {
    const response = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, status, path)
    if (status === 503) { assert.match(response.headers.get('cache-control'), /no-store/); assert.equal(response.headers.get('retry-after'), '300') }
    if (path === '/maintenance') assert.match(await response.text(), /잠시 쉬어가고 있어요/)
  }
  for (const path of ['/api/cron/notifications','/api/cron/errors','/api/cron/error-alerts','/api/cron/operator-contact']) {
    assert.equal((await fetch(origin + path)).status, 401)
    const response = await fetch(origin + path, { headers: { Authorization: 'Bearer local-fixture' } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).reason, 'maintenance')
  }
  const state = await (await fetch(origin + '/api/maintenance')).json()
  assert.equal(state.mode, 'locked')
  assert.equal(Object.keys(state).sort().join(','), 'end,message,mode,start')
  const post = await fetch(origin + '/api/operator-posts/unread', { method: 'POST', body: '{}' })
  assert.equal(post.status, 503)
  const action = await fetch(origin + '/app/checklist', { method: 'POST', headers: { 'Next-Action': 'fake' }, redirect: 'manual' })
  assert.equal(action.status, 303)
  console.log('PASS production HTTP: static 503/no-store, protected pages and writes, all Cron skips, DB-independent status')
}
check().catch(error => { console.error(error); console.error(output); process.exitCode = 1 }).finally(() => server.kill())
