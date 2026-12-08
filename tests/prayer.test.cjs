/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { actionErrors, clientAction } = require('./helpers/action-errors.cjs')
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/prayer.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, context)
const { prayerMinutes, validDate, prayerTime } = context.exports

test('prayer time validates integer inputs, minute boundaries and daily maximum', () => {
  assert.equal(prayerMinutes('1', '30'), 90)
  assert.equal(prayerMinutes('', '30'), 30)
  assert.equal(prayerMinutes('24', '0'), 1440)
  for (const pair of [['24', '1'], ['0', '60'], ['-1', '0'], ['1.5', '0'], ['Infinity', '0'], ['1e3', '0']]) {
    assert.equal(prayerMinutes(...pair), null)
  }
  assert.equal(prayerTime(90), '1시간 30분')
})

test('calendar validation rejects impossible dates and malformed values', () => {
  assert.equal(validDate('2028-02-29'), true)
  for (const value of ['2026-02-29', '2026-13-01', '', '2026-1-01', '2026-12-01T00:00:00Z']) {
    assert.equal(validDate(value), false)
  }
})

test('prayer actions reject malformed input and refresh totals only after successful writes', async () => {
  let fail = false
  const writes = [], refreshed = []
  const scope = { exports: {}, require(name) {
    if (name === '@/lib/action-errors' || name === './action-errors') return actionErrors
    if (name === '@/lib/client-action') return clientAction
    if (name === '@/lib/prayer') return context.exports
    if (name === 'next/cache') return { revalidatePath: (...args) => refreshed.push(args) }
    if (name === '@/utils/supabase/server') return { createClient: async () => ({ rpc: async (...args) => {
      writes.push(args)
      return { error: fail ? { message: '保存失敗' } : null }
    } }) }
    throw new Error(name)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/app/prayer/actions.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, scope)
  const actions = scope.exports
  assert.ok((await actions.savePrayerRecord('campaign', '2026-02-30', '1', '0', true)).error)
  assert.ok((await actions.savePrayerRecord('campaign', '2026-12-01', '24', '1', true)).error)
  assert.ok((await actions.savePrayerCampaign('community', null, '2026-12-02', '2026-12-01', '10')).error)
  assert.ok((await actions.savePrayerCampaign('community', null, '2026-12-01', '2026-12-02', '0')).error)
  assert.equal(writes.length, 0)
  assert.ok((await actions.savePrayerRecord('campaign', '2026-12-01', '1', '30', true)).success)
  assert.equal(writes[0][1].p_minutes, 90)
  assert.equal(refreshed.length, 1)
  fail = true
  assert.ok((await actions.savePrayerRecord('campaign', '2026-12-01', '1', '30', true)).error)
  assert.equal(refreshed.length, 1)
})
