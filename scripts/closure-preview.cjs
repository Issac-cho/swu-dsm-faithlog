/* eslint-disable @typescript-eslint/no-require-imports */
// Static SSR visual fixture only. No Supabase client, credentials, hydration or mutation handlers.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const root = path.resolve(__dirname, '..')
function load(file, imports = {}) {
  const context = { exports: {}, Intl, crypto: require('node:crypto'), require: name => name in imports ? imports[name] : require(name) }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, context)
  return context.exports
}
const model = load('src/lib/community-closure.ts')
const Controls = load('src/components/CommunityClosureControls.tsx', {
  'next/navigation': { useRouter: () => ({ refresh() {}, push() {} }) },
  '@/components/ui/button': load('src/components/ui/button.tsx'),
  '@/components/ui/input': load('src/components/ui/input.tsx'),
  '@/lib/community-closure': model,
  '@/app/app/community/closure/actions': { changeClosure() { throw Error('Preview has no mutations') } },
}).default
const base = { state: 'active', name: '테스트 공동체', dueAt: '2026-12-22T08:00:00Z', requestId: null, canManage: true, members: 12, expired: false, ready: true, attempts: 0, reference: null }
const states = {
  active: base,
  scheduled: { ...base, state: 'scheduled', requestId: '10000000-0000-4000-8000-000000000001' },
  member: { ...base, state: 'scheduled', canManage: false },
  failed: { ...base, state: 'failed', expired: true, attempts: 5, reference: '00000000-0000-4000-8000-000000000002' },
  unavailable: { ...base, ready: false },
}
const staticRoot = path.join(root, '.next', 'static')
http.createServer((request, response) => {
  if (request.method !== 'GET') { response.writeHead(405); response.end(); return }
  const url = new URL(request.url, 'http://127.0.0.1:3011')
  if (url.pathname.startsWith('/_next/static/')) {
    const target = path.resolve(staticRoot, url.pathname.slice('/_next/static/'.length))
    if (!target.startsWith(staticRoot + path.sep) || !fs.existsSync(target)) { response.writeHead(404); response.end(); return }
    response.setHeader('Content-Type', target.endsWith('.css') ? 'text/css' : 'font/woff2')
    response.end(fs.readFileSync(target)); return
  }
  const state = Object.hasOwn(states, url.searchParams.get('state')) ? url.searchParams.get('state') : 'active'
  const css = fs.readdirSync(path.join(staticRoot, 'chunks')).filter(file => file.endsWith('.css')).map(file => `<link rel="stylesheet" href="/_next/static/chunks/${file}">`).join('')
  const content = renderToStaticMarkup(React.createElement(Controls, { community: '10000000-0000-4000-8000-000000000001', status: states[state], operator: state === 'failed' }))
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>공동체 폐쇄 정적 검토</title>${css}</head><body><main class="mx-auto max-w-xl space-y-4 p-4"><h1 class="text-2xl font-bold">공동체 폐쇄 화면 검토</h1><p class="text-sm">합성 데이터의 정적 미리보기입니다. 작업 버튼은 서버에 연결되지 않습니다.</p><nav class="flex flex-wrap gap-3 text-sm">${Object.keys(states).map(key => `<a class="underline" href="?state=${key}">${key}</a>`).join('')}</nav>${content}</main></body></html>`)
}).listen(3011, '127.0.0.1', () => console.log('Static closure preview http://127.0.0.1:3011 (no database connection)'))
