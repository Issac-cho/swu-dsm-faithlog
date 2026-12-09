/* eslint-disable @typescript-eslint/no-require-imports */
// Run explicitly after error-alerts.sql in an isolated local DB, not in the ordinary unit suite.
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const assert = require('node:assert/strict')
const run = promisify(execFile)
const database = process.argv[2]
if (!/^error_alert_test\d+$/.test(database || '')) throw new Error('Use an isolated error_alert_testN database')
const psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
const args = ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', '55439', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1']
const sql = async text => (await run(psql, [...args, '-c', text], { timeout: 15000 })).stdout.trim()

async function main() {
  await sql(`
    INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000001');
    INSERT INTO public.system_operators VALUES('10000000-0000-4000-8000-000000000001');
    INSERT INTO public.error_alert_preferences(user_id,enabled,enabled_at) VALUES('10000000-0000-4000-8000-000000000001',true,now()-interval '1 hour');
    INSERT INTO public.push_devices(user_id,endpoint,keys) VALUES('10000000-0000-4000-8000-000000000001','first','{}');
    DO $$ DECLARE i int; j jsonb; BEGIN
      FOR i IN 1..19 LOOP
        PERFORM public.test_error('seed-'||i); PERFORM public.enqueue_error_alerts(); j:=public.claim_error_alert();
        PERFORM public.finish_error_alert((j->>'id')::uuid,(j->>'token')::uuid,'accepted');
      END LOOP;
    END $$;
    INSERT INTO public.push_devices(user_id,endpoint,keys) VALUES('10000000-0000-4000-8000-000000000001','second','{}');
    SELECT public.test_error('parallel'); SELECT public.enqueue_error_alerts();
  `)
  const first = sql('BEGIN; SELECT public.claim_error_alert(); SELECT pg_sleep(1); COMMIT;')
  const second = sql('BEGIN; SELECT public.claim_error_alert(); COMMIT;')
  const outputs = await Promise.all([first, second])
  const jobs = outputs.map(output => { const line = output.split('\n').find(line => line.startsWith('{')); assert.ok(line, 'No job claimed: ' + output); return JSON.parse(line) })
  assert.notEqual(jobs[0].id, jobs[1].id)
  assert.equal(jobs[0].round, jobs[1].round)
  assert.equal(await sql('SELECT count(*) FROM public.error_alert_rounds WHERE quota_at IS NOT NULL'), '20')
  await sql("SELECT public.test_error('over-quota'); SELECT public.enqueue_error_alerts();")
  assert.equal(await sql("SELECT coalesce(public.claim_error_alert()::text,'none')"), 'none')
  console.log('Concurrent claims: two devices, one account quota slot, no duplicate claim or deadlock; 21st round limited.')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
