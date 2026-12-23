/* eslint-disable @typescript-eslint/no-require-imports */
// Isolated browser fixture: real recovery components, no credentials or live API calls.
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { chromium, expect } = require('@playwright/test')
const { webpack } = require('next/dist/compiled/webpack/webpack')

async function main() {
  const root = process.cwd()
  const temp = await fs.mkdtemp(path.join(root, '.tmp-recovery-browser-'))
  let server, browser
  try {
    await fs.writeFile(path.join(temp, 'loader.cjs'), `module.exports = source => require(${JSON.stringify(require.resolve('typescript'))}).transpileModule(source, {compilerOptions:{module:1,target:7,jsx:4,esModuleInterop:true}}).outputText`)
    await fs.writeFile(path.join(temp, 'entry.tsx'), `
      import * as React from 'react'
      import { createRoot } from 'react-dom/client'
      import { callAction } from '@/lib/client-action'
      import ActionRecovery from '@/components/ActionRecovery'
      import ErrorRecovery from '@/components/ErrorRecovery'
      import { useUnsavedChanges } from '@/app/app/admin/useUnsavedChanges'
      function App() {
        const [text,setText]=React.useState('')
        const [error,setError]=React.useState('')
        useUnsavedChanges(text)
        async function save() {
          window.executions=(window.executions||0)+1
          const result=await callAction('saveReflection',async()=>{throw new Error('Failed to find Server Action "old-build"')})
          setError(result.error)
        }
        if(location.pathname==='/asset') return <ErrorRecovery error={Object.assign(new Error('private-url'),{name:'ChunkLoadError'})} retry={()=>{window.retries=(window.retries||0)+1}} />
        if(location.pathname==='/network') return <ErrorRecovery error={new TypeError('Failed to fetch')} retry={()=>{window.retries=(window.retries||0)+1}} />
        return <><label>다짐<textarea value={text} onChange={e=>setText(e.target.value)} /></label><button onClick={save}>저장</button><p>{error}</p><ActionRecovery /></>
      }
      createRoot(document.getElementById('root')).render(<App />)
    `)
    await new Promise((resolve, reject) => webpack({
      mode: 'production', entry: path.join(temp, 'entry.tsx'),
      output: { path: temp, filename: 'bundle.js' },
      resolve: { alias: { '@': path.join(root, 'src') }, extensions: ['.tsx', '.ts', '.js'], modules: [path.join(root, 'node_modules'), 'node_modules'] },
      module: { rules: [{ test: /\.tsx?$/, use: path.join(temp, 'loader.cjs') }] },
      optimization: { minimize: false },
    }, (error, stats) => error || stats.hasErrors() ? reject(error || Error(stats.toString({ all: false, errors: true }))) : resolve()))
    const bundle = await fs.readFile(path.join(temp, 'bundle.js'))
    server = http.createServer((req, res) => {
      if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); res.end(bundle) }
      else if (req.url === '/api/errors') { res.writeHead(204); res.end() }
      else { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end('<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/bundle.js"></script>') }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 320, height: 700 } })
    await page.goto(base)
    await page.getByLabel('다짐').fill('fixture private text')
    await page.getByRole('button', { name: '저장', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('버전')
    await expect(page.getByLabel('다짐')).toHaveValue('fixture private text')
    expect(await page.evaluate(() => window.executions)).toBe(1)
    page.once('dialog', dialog => dialog.dismiss())
    await page.getByRole('button', { name: '새로고침', exact: true }).click()
    await expect(page.getByLabel('다짐')).toHaveValue('fixture private text')
    await expect(page.getByRole('alert')).toBeVisible()
    let dialogs = 0
    page.on('dialog', async dialog => { dialogs++; await dialog.accept() })
    await Promise.all([page.waitForNavigation(), page.getByRole('button', { name: '새로고침', exact: true }).click()])
    expect(dialogs).toBe(1) // No second native dirty-form prompt.
    expect(await page.evaluate(() => window.executions || 0)).toBe(0)
    await expect(page.getByLabel('다짐')).toHaveValue('')
    await page.goto(`${base}/asset`)
    await expect(page.getByRole('alert')).toContainText('파일')
    await Promise.all([page.waitForNavigation(), page.getByRole('button', { name: '새로고침', exact: true }).click()])
    expect(await page.evaluate(() => window.retries || 0)).toBe(0)
    await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.goto(`${base}/network`)
    await expect(page.getByRole('alert')).toContainText('연결 상태')
    expect(await page.evaluate(() => window.retries || 0)).toBe(0)
    await page.getByRole('button', { name: '연결 확인 후 다시 불러오기', exact: true }).click()
    expect(await page.evaluate(() => window.retries)).toBe(1)
    await expect(page).toHaveURL(`${base}/network`)
    console.log('PASS browser: input retained, cancel retained, confirmed reload once, no action replay, asset full reload, 320px boundary, manual network retry only')
  } finally {
    await browser?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    // Verify the disposable directory stays within this checkout before removing it.
    if (path.dirname(temp) === root && path.basename(temp).startsWith('.tmp-recovery-browser-')) await fs.rm(temp, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
