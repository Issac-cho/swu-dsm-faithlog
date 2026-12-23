/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { load, errorRecord } = require('./helpers/action-errors.cjs')

test('render network failures get temporary references and ingestion classification; unknown TypeError stays unexpected', async () => {
  for (const [error, type, category] of [
    [new TypeError('Failed to fetch'), 'network_error', 'temporary'],
    [{ name: 'TimeoutError' }, 'timeout', 'temporary'],
    [new TypeError('private arbitrary text'), 'unknown', 'unexpected'],
  ]) {
    const storage = new Map()
    const api = load('src/lib/client-errors.ts', {}, [], {
      location: { pathname: '/app/cell' }, navigator: { onLine: true }, setTimeout: () => 1,
      localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    })
    const reference = api.reportClientError('browser.render', error)
    const [report] = JSON.parse([...storage.values()][0])
    assert.equal(report.failureType, type)
    assert.match(reference, new RegExp(`^FL-${category}-`))
    assert.equal(errorRecord.validClientError(report), true)
    let saved
    const route = load('src/app/api/errors/route.ts', {
      '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'verified-user' } } }) } }) },
      '@/lib/error-store': { errorStoreRpc: async (_name, args) => { saved = args.p_record; return { ok: true, value: true } } },
    }, [], { URL, Response })
    assert.equal((await route.POST({ url: 'https://app.test/api/errors', headers: new Headers({ origin: 'https://app.test' }), text: async () => JSON.stringify(report) })).status, 204)
    assert.equal(saved.category, category)
    assert.equal(saved.reference, reference)
    if (category === 'temporary') assert.match(saved.publicMessage, /통신|초과/)
    assert.doesNotMatch(JSON.stringify(saved), /private arbitrary text/)
  }
})

test('offline observations never mask server digests, and old browser reports remain valid', () => {
  const errors = load('src/lib/client-errors.ts', {}, [], { navigator: { onLine: false } })
  assert.equal(errors.clientFailureType({}), 'offline')
  assert.equal(errors.clientFailureType({ digest: 'FL-configuration-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }), 'server_error')
  const old = { reference: 'FL-unexpected-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', timestamp: new Date().toISOString(), operation: 'browser.render', route: '/app/cell' }
  assert.equal(errorRecord.validClientError(old), true)
  assert.equal(errorRecord.clientErrorCategory(old), 'unexpected')
  assert.equal(errorRecord.clientErrorCategory({ ...old, failureType: 'network_error' }), 'temporary')
})

test('network recovery explains connection and timeout without automatic retry or a write replay', () => {
  for (const [error, navigator, expected] of [
    [new TypeError('Failed to fetch'), { onLine: true }, /서버와 통신하지 못했습니다/],
    [{ name: 'TimeoutError' }, { onLine: true }, /시간이 초과/],
    [new TypeError('Failed to fetch'), { onLine: false }, /오프라인/],
  ]) {
    const errors = load('src/lib/client-errors.ts', {}, [], { navigator })
    const imports = {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), '@/lib/client-errors': errors,
      '@/lib/page-recovery': load('src/lib/page-recovery.ts'),
    }
    const Recovery = load('src/components/ErrorRecovery.tsx', imports).default
    const html = renderToStaticMarkup(React.createElement(Recovery, { error, retry() {} }))
    assert.match(html, expected)
    assert.match(html, /연결 확인 후 다시 불러오기/)
    assert.match(html, /FL-temporary-/)
    let retries = 0
    const Direct = load('src/components/ErrorRecovery.tsx', { ...imports, react: { useState: init => [init()], useEffect() {} } }).default
    const tree = Direct({ error, retry: () => { retries++ } })
    const descendants = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(descendants) : [node, ...descendants(node.props?.children)]
    const button = descendants(tree).find(node => node.type === 'button')
    assert.equal(retries, 0)
    button.props.onClick()
    assert.equal(retries, 1)
  }
})
