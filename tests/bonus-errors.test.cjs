/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrorsWithLogs } = require('./helpers/action-errors.cjs')

test('reward failures expose only approved messages and retain details in server logs', async () => {
  let error
  const logs = []
  const actionErrors = actionErrorsWithLogs(logs)
  const context = {
    exports: {},
    console: { error: (...args) => logs.push(args) },
    require: name => name === '@/lib/action-errors' ? actionErrors : name === '@/lib/community-modules-server' ? { moduleActionError: async () => null } : name === 'next/cache' ? { revalidatePath() {} } : {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
        rpc: async () => ({ error }),
      }),
    },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/app/dashboard/actions.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, context)
  for (const code of ['42501', '23505', 'P0001']) {
    error = { code, message: 'private talent_transactions constraint name', details: 'internal detail' }
    const result = await context.exports.claimPerfectWeekBonus('2026-11-15')
    assert.equal(JSON.stringify(result).includes('talent_transactions'), false)
    assert.equal(logs.at(-1).code, code)
    assert.equal(logs.at(-1).reference, result.reference)
    assert.equal(JSON.stringify(logs).includes('internal detail'), false)
  }
  error = { code: 'P0001', message: '해당 주의 기본 항목을 모두 완료해야 보상을 받을 수 있습니다.' }
  assert.ok((await context.exports.claimPerfectWeekBonus('2026-11-15')).error.startsWith(error.message))
})
