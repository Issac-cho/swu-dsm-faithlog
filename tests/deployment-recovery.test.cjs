/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { load, actionErrorsWithLogs } = require('./helpers/action-errors.cjs')

test('signup duplicates are warnings with exact codes, not unknown outages or leaked messages', () => {
  const logs = [], errors = actionErrorsWithLogs(logs)
  for (const code of ['user_already_exists', 'email_exists', 'phone_exists']) {
    const result = errors.actionFailure('signup', { code, status: 422, message: 'secret@example.test password=private' })
    assert.equal(result.code, 'conflict')
    assert.match(result.error, /이미 가입된 정보.*로그인/)
    assert.equal(logs.at(-1).severity, 'warning')
    assert.equal(logs.at(-1).category, 'conflict')
    assert.equal(logs.at(-1).code, code)
    assert.equal(logs.at(-1).status, 422)
    assert.doesNotMatch(JSON.stringify(logs) + result.error, /secret@example|password=private|요청 결과를 확인하지/)
  }
  assert.equal(errors.actionFailure('signup', { code: 'other', status: 422 }).code, 'unexpected')
  assert.equal(errors.actionFailure('login', { code: 'user_already_exists' }).code, 'unexpected')
  assert.equal(errors.actionFailure('signup', { message: 'fetch failed', status: 503 }).code, 'temporary')
})

test('deployment recovery is explicit and never repeats actions or stores caller data', async () => {
  let executions = 0, reports = 0, reloads = 0, allow = false, reset
  const recovery = load('src/lib/page-recovery.ts', {}, [], { window: {
    confirm: () => allow, setTimeout: fn => { reset = fn }, location: { reload: () => { reloads++ } },
  } })
  let updates = 0
  const unsubscribe = recovery.subscribeRecovery(() => updates++)
  const clientErrors = load('src/lib/client-errors.ts')
  const api = load('src/lib/client-action.ts', {
    './client-errors': { ...clientErrors, reportClientError: () => { reports++; return 'safe-reference' } },
    './page-recovery': recovery,
  })
  const result = await api.callAction('saveReflection', async () => {
    executions++
    throw new Error('Failed to find Server Action "private-id"')
  })
  assert.equal(executions, 1)
  assert.equal(reports, 1)
  assert.equal(reloads, 0)
  assert.equal(recovery.recoverySnapshot().type, 'deployment_mismatch')
  assert.match(result.error, /버전.*사라질 수/)
  assert.doesNotMatch(JSON.stringify(recovery.recoverySnapshot()) + result.error, /private-id|private prayer|secret/)
  recovery.reloadPage() // Cancel preserves the notice and the current page.
  assert.equal(reloads, 0)
  assert.equal(recovery.isConfirmedReload(), false)
  allow = true
  recovery.reloadPage()
  assert.equal(reloads, 1)
  assert.equal(executions, 1)
  assert.equal(recovery.isConfirmedReload(), true)
  reset()
  assert.equal(recovery.isConfirmedReload(), false)
  recovery.dismissRecovery()
  await api.callAction('logout', async () => { throw new TypeError('Failed to fetch') })
  assert.equal(recovery.recoverySnapshot(), null)
  recovery.showRecovery('ignored', 'offline')
  assert.equal(recovery.recoverySnapshot(), null)
  assert.equal(updates, 2)
  unsubscribe()
})

test('recovery UI uses a manual full reload only for asset/deployment failures', () => {
  const recovery = load('src/lib/page-recovery.ts')
  const errors = load('src/lib/client-errors.ts')
  const Recovery = load('src/components/ErrorRecovery.tsx', {
    'react': React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@/lib/client-errors': errors, '@/lib/page-recovery': recovery,
  }).default
  for (const [error, reload] of [
    [{ name: 'ChunkLoadError', message: 'https://private.test/asset.js' }, true],
    [{ message: 'Failed to find Server Action "private-id"' }, true],
    [{ message: 'Failed to fetch' }, false],
    [{ message: 'private internal' }, false],
  ]) {
    const html = renderToStaticMarkup(React.createElement(Recovery, { error, retry() {} }))
    assert.equal(html.includes('>새로고침</button>'), reload)
    assert.equal(html.includes('>다시 시도</button>'), !reload && error.message !== 'Failed to fetch')
    assert.doesNotMatch(html, /private\.test|private-id|private internal|입력은 유지됩니다/)
  }
  recovery.showRecovery('safe-reference', 'asset_load')
  const Notice = load('src/components/ActionRecovery.tsx', {
    'react': { useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    'react/jsx-runtime': require('react/jsx-runtime'), '@/lib/page-recovery': recovery,
  }).default
  const html = renderToStaticMarkup(React.createElement(Notice))
  assert.match(html, /role="alert"/)
  assert.match(html, /파일.*새로고침/)
  assert.match(html, /자동으로 다시 실행하지/)
  assert.match(html, /safe-reference/)
  assert.equal(recovery.serverRecoverySnapshot(), null)
})
