/* eslint-disable @typescript-eslint/no-require-imports */
// Real contact UI, loopback server and mocked Actions only; no production credentials.
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { chromium, expect } = require('@playwright/test')
const { webpack } = require('next/dist/compiled/webpack/webpack')

async function main() {
  const root = process.cwd(), temp = await fs.mkdtemp(path.join(root, '.tmp-contact-browser-'))
  let browser, server, page
  try {
    const mockActions = `
      const fail=()=>({error:'로그인 상태를 확인할 수 없습니다.',code:'authentication'})
      const authorized=()=>localStorage.getItem('fixture-login')==='yes'
      const pause=()=>new Promise(resolve=>setTimeout(resolve,150))
      export async function contactPosts(){return {data:window.fixture.posts}}
      export async function contactPost(id){return {data:window.fixture.posts.find(p=>p.id===id)}}
      export async function savePost(id,kind,title,body,state){window.fixture.calls++;await pause();if(!authorized())return fail();window.fixture.saves.push(id);window.fixture.posts=[{id,kind,title,body,state,published_at:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()}];return {success:true}}
      export async function deleteDraft(id){window.fixture.deletes++;await pause();if(!authorized())return fail();window.fixture.posts=window.fixture.posts.filter(p=>p.id!==id);return {success:true}}
      export async function submitInquiry(id){window.fixture.inquiries.push(id);await pause();return authorized()?{success:true}:fail()}
      export async function inquiryList(){return {data:[]}}
      export async function readInquiry(){return {data:null}}
      export async function setContactPreference(){return {success:true}}
    `
    await fs.writeFile(path.join(temp, 'loader.cjs'), `module.exports=function(source){if(this.resourcePath.replaceAll('\\\\','/').endsWith('/app/app/contact/actions.ts'))source=${JSON.stringify(mockActions)};if(this.resourcePath.endsWith('PostReadReceipt.tsx'))source='export default function Receipt(){return null}';return require(${JSON.stringify(require.resolve('typescript'))}).transpileModule(source,{compilerOptions:{module:1,target:7,jsx:4,esModuleInterop:true}}).outputText}`)
    await fs.writeFile(path.join(temp, 'link.tsx'), `import * as React from 'react';export default function Link(props){return <a {...props}/>}`)
    await fs.writeFile(path.join(temp, 'navigation.js'), 'export const useRouter=()=>({refresh(){}})')
    await fs.writeFile(path.join(temp, 'unread.js'), 'export const usePostUnread=()=>({count:0,unreadIds:[],refresh(){}})')
    await fs.writeFile(path.join(temp, 'entry.tsx'), `
      import * as React from 'react';import {createRoot} from 'react-dom/client'
      import Manager from '@/app/app/operator/contact/ContactManager';import Board from '@/app/app/contact/ContactBoard'
      window.fixture={calls:0,saves:[],deletes:0,posts:[],inquiries:[]}
      createRoot(document.getElementById('root')).render(location.pathname==='/login'?<button onClick={()=>localStorage.setItem('fixture-login','yes')}>모의 로그인</button>:location.pathname==='/board'?<Board initial={[]} initialError=""/>:<Manager initialEnabled={false} initialUnread={0} initialTab="posts"/>)
    `)
    await new Promise((resolve, reject) => webpack({
      mode: 'production', entry: path.join(temp, 'entry.tsx'), output: { path: temp, filename: 'bundle.js' },
      resolve: { alias: { 'next/link': path.join(temp, 'link.tsx'), 'next/navigation': path.join(temp, 'navigation.js'), '@/components/PostUnreadProvider': path.join(temp, 'unread.js'), '@': path.join(root, 'src') }, extensions: ['.tsx', '.ts', '.js'], modules: [path.join(root, 'node_modules'), 'node_modules'] },
      module: { rules: [{ test: /\.tsx?$/, use: path.join(temp, 'loader.cjs') }] }, optimization: { minimize: false }, performance: { hints: false },
    }, (error, stats) => error || stats.hasErrors() ? reject(error || Error(stats.toString({ all: false, errors: true }))) : resolve()))
    const bundle = await fs.readFile(path.join(temp, 'bundle.js'))
    server = http.createServer((req, res) => {
      res.setHeader('content-type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html; charset=utf-8')
      // The isolated bundle does not run Tailwind: supply the dialog layer geometry.
      res.end(req.url === '/bundle.js' ? bundle : '<!doctype html><meta name="viewport" content="width=device-width"><style>[data-slot="dialog-overlay"]{position:fixed;inset:0;z-index:50}[data-slot="dialog-content"]{position:fixed;z-index:51;top:50%;left:50%;transform:translate(-50%,-50%);width:calc(100% - 32px);max-height:90vh;overflow:auto;background:white}textarea{display:block;max-width:100%}</style><div id="root"></div><script src="/bundle.js"></script>')
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true })
    page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.goto(base)
    await page.getByRole('button', { name: '공지 작성', exact: true }).click()
    await page.getByRole('textbox', { name: '제목', exact: true }).fill('fixture title')
    await page.getByRole('textbox', { name: '본문', exact: true }).fill('fixture private body')
    await page.getByRole('button', { name: '초안 저장', exact: true }).evaluate(button => { button.click(); button.click() })
    await expect(page.getByRole('link', { name: '별도 탭에서 로그인' })).toBeVisible()
    expect(await page.evaluate(() => window.fixture.calls)).toBe(1)
    await expect(page.getByRole('textbox', { name: '본문', exact: true })).toHaveValue('fixture private body')
    const [popup] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('link', { name: '별도 탭에서 로그인' }).click(),
    ])
    await popup.getByRole('button', { name: '모의 로그인' }).click()
    await popup.close()
    expect(await page.evaluate(() => window.fixture.calls)).toBe(1)
    await expect(page.getByRole('textbox', { name: '본문', exact: true })).toHaveValue('fixture private body')
    await page.getByRole('button', { name: '초안 저장', exact: true }).click()
    await expect(page.getByRole('button', { name: /초안fixture title/ })).toBeVisible()
    expect(await page.evaluate(() => window.fixture.saves.length)).toBe(1)
    await page.getByRole('button', { name: /초안fixture title/ }).click()
    await page.evaluate(() => localStorage.removeItem('fixture-login'))
    page.on('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: '초안 삭제', exact: true }).click()
    await expect(page.getByRole('link', { name: '별도 탭에서 로그인' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '본문', exact: true })).toHaveValue('fixture private body')
    expect(await page.evaluate(() => window.fixture.posts.length)).toBe(1)
    await page.evaluate(() => localStorage.setItem('fixture-login', 'yes'))
    await page.getByRole('button', { name: '초안 삭제', exact: true }).click()
    await expect(page.getByText('등록된 공지가 없습니다.')).toBeVisible()
    await page.goto(`${base}/board`)
    await page.evaluate(() => localStorage.removeItem('fixture-login'))
    await page.getByRole('button', { name: '운영자에게 문의 또는 버그 제보' }).click()
    await page.getByRole('textbox', { name: '제목', exact: true }).fill('fixture inquiry')
    await page.getByRole('textbox', { name: '본문', exact: true }).fill('fixture inquiry body')
    await page.getByRole('button', { name: '보내기', exact: true }).evaluate(button => { button.click(); button.click() })
    await expect(page.getByRole('link', { name: '별도 탭에서 로그인' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '본문', exact: true })).toHaveValue('fixture inquiry body')
    expect(await page.evaluate(() => window.fixture.inquiries.length)).toBe(1)
    await page.evaluate(() => localStorage.setItem('fixture-login', 'yes'))
    await page.getByRole('button', { name: '보내기', exact: true }).click()
    await expect(page.getByText('운영자에게 메시지를 보냈어요.')).toBeVisible()
    const ids = await page.evaluate(() => window.fixture.inquiries)
    expect(ids[0]).toBe(ids[1])
    console.log('PASS Chromium mock Actions: retained editor/inquiry, login in separate tab, no auto replay, double-submit guard, explicit save/delete retry, stable request id')
  } catch (error) {
    if (page) console.error(await page.evaluate(() => ({ url: location.href, links: [...document.querySelectorAll('a')].map(a => ({ href: a.getAttribute('href'), target: a.target })), text: document.body.innerText })))
    throw error
  } finally {
    await browser?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    if (path.dirname(temp) === root && path.basename(temp).startsWith('.tmp-contact-browser-')) await fs.rm(temp, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
