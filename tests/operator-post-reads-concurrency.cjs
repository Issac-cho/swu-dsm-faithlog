/* eslint-disable @typescript-eslint/no-require-imports */
// Explicit local test, after operator-post-reads.sql in a disposable cluster at this port.
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const assert = require('node:assert/strict')
const run = promisify(execFile)
const psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
const args = ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', '55441', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
const sql = async text => (await run(psql, [...args, '-c', text], { timeout: 15000 })).stdout.trim()
const uid = '10000000-0000-4000-8000-000000000001', post = '20000000-0000-4000-8000-000000000001'

async function main() {
  assert.match(await sql('SHOW data_directory'), /[\\/]\.tmp-post-reads-pg$/)
  await sql(`INSERT INTO auth.users(id) VALUES('${uid}');
    INSERT INTO public.operator_posts(id,kind,title,body,state,published_at) VALUES('${post}','update','test','test','published',now());`)
  const transaction = `BEGIN; SELECT set_config('request.jwt.claim.sub','${uid}',true); SET LOCAL ROLE authenticated;
    SELECT public.mark_operator_post_read('${post}'); SELECT pg_sleep(0.5); COMMIT;`
  await Promise.all([sql(transaction), sql(transaction)])
  assert.equal(await sql('SELECT count(*) FROM public.operator_post_reads'), '1')
  const result = await sql(`SELECT set_config('request.jwt.claim.sub','${uid}',false); SELECT public.operator_post_unread_status()->>'count';`)
  assert.equal(result.split('\n').at(-1), '0')
  console.log('Two simultaneous readers: one durable read, count zero, no duplicate or deadlock.')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
