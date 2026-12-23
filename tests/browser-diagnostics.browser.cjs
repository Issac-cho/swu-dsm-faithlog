/* eslint-disable @typescript-eslint/no-require-imports */
// Real browser fetch/recovery observation; collection is loopback-only, no credentials.
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { chromium, expect } = require('@playwright/test')
const { webpack } = require('next/dist/compiled/webpack/webpack')

async function main() {
  const root = process.cwd(), temp = await fs.mkdtemp(path.join(root, '.tmp-browser-diag-'))
  let browser, server, mode = 'drop'
  const reports = []
  try {
    await fs.writeFile(path.join(temp, 'loader.cjs'), `module.exports=source=>require(${JSON.stringify(require.resolve('typescript'))}).transpileModule(source,{compilerOptions:{module:1,target:7,jsx:4,esModuleInterop:true}}).outputText`)
    await fs.writeFile(path.join(temp, 'entry.tsx'), `
      import * as React from 'react';import{createRoot}from'react-dom/client'
      import ErrorRecovery from '@/components/ErrorRecovery';import Marker from '@/components/RecoveryPageMarker'
      import{installBrowserDiagnostics}from'@/lib/browser-diagnostics';import{flushClientErrors}from'@/lib/client-errors'
      installBrowserDiagnostics();window.addEventListener('online',()=>void flushClientErrors())
      function App(){const[error,setError]=React.useState(null);const[ready,setReady]=React.useState(false)
        async function load(){window.loads=(window.loads||0)+1;try{const r=await fetch('/api/fixture-data?private=secret');if(!r.ok)throw new TypeError('Failed to fetch');await r.text();setError(null);setReady(true)}catch(e){setError(e)}}
        React.useEffect(()=>{void load()},[])
        if(error)return <ErrorRecovery error={error} retry={()=>void load()}/>
        return ready?<><Marker/><p>복구된 정상 화면</p></>:<p>불러오는 중</p>}
      createRoot(document.getElementById('root')).render(<App/> )
    `)
    await new Promise((resolve, reject) => webpack({
      mode: 'production', entry: path.join(temp, 'entry.tsx'), output: { path: temp, filename: 'bundle.js' },
      resolve: { alias: { '@': path.join(root, 'src') }, extensions: ['.tsx', '.ts', '.js'], modules: [path.join(root, 'node_modules'), 'node_modules'] },
      module: { rules: [{ test: /\.tsx?$/, use: path.join(temp, 'loader.cjs') }] }, optimization: { minimize: false },
    }, (error, stats) => error || stats.hasErrors() ? reject(error || Error(stats.toString({ all: false, errors: true }))) : resolve()))
    const bundle = await fs.readFile(path.join(temp, 'bundle.js'))
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/api/errors')) {
        let raw = ''; req.on('data', data => { raw += data }); req.on('end', () => { reports.push({ endpoint: req.url, body: JSON.parse(raw) }); res.writeHead(204); res.end() }); return
      }
      if (req.url.startsWith('/api/fixture-data')) {
        if (mode === 'drop') { req.socket.destroy(); return }
        res.writeHead(mode === '503' ? 503 : 200, { 'x-nextjs-deployment-id': 'dpl_fixture456' }); res.end('fixture response'); return
      }
      res.setHeader('content-type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html; charset=utf-8')
      res.end(req.url === '/bundle.js' ? bundle : '<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/bundle.js"></script>')
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.goto(`http://127.0.0.1:${server.address().port}/app/cell`)
    await expect(page.getByRole('button', { name: '연결 확인 후 다시 불러오기' })).toBeVisible()
    await expect.poll(() => reports.length).toBe(1)
    const initial = reports[0].body
    expect(initial.diagnostics.request.kind).toBe('api')
    expect(initial.diagnostics.request.httpStatus).toBe(null)
    expect(initial.diagnostics.visibility).toBe('visible')
    expect(initial.diagnostics.online).toBe(true)
    expect(await page.evaluate(() => window.loads)).toBe(1)
    mode = '503'
    await page.getByRole('button', { name: '연결 확인 후 다시 불러오기' }).click()
    await expect.poll(() => reports.filter(r => r.body.outcome === 'error_again').length).toBe(1)
    mode = 'ok'
    await page.getByRole('button', { name: '연결 확인 후 다시 불러오기' }).click()
    await expect(page.getByText('복구된 정상 화면')).toBeVisible()
    await expect.poll(() => reports.filter(r => r.body.outcome === 'page_rendered').length).toBe(1)
    expect(reports.find(r => r.body.outcome === 'error_again').body.diagnostics.recentRequests.some(r => r.httpStatus === 503 && r.serverDeploymentId === 'dpl_fixture456')).toBe(true)
    expect(reports.find(r => r.body.outcome === 'page_rendered').body.diagnostics.recentRequests.some(r => r.httpStatus === 200)).toBe(true)
    expect(reports.filter(r => r.endpoint === '/api/errors').length).toBe(1)
    expect(reports.filter(r => r.body.kind === 'recovery').every(r => r.body.reference === initial.reference)).toBe(true)
    expect(JSON.stringify(reports)).not.toMatch(/private=secret|fixture response|fixture-data|127\.0\.0\.1/)
    expect(await page.evaluate(() => window.loads)).toBe(3)
    console.log('PASS Chromium: actual fetch rejection/status observation, original error correlation, manual retry failure then page commit, no action replay or sensitive URLs')
  } finally {
    await browser?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    if (path.dirname(temp) === root && path.basename(temp).startsWith('.tmp-browser-diag-')) await fs.rm(temp, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
