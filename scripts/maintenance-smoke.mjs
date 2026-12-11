import { existsSync } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { check, configuration, verifyMode, signIn, accountGuard, snapshot, restoreAccount, koreanDate, rows, uuid } from './maintenance/core.mjs'
import { loginPage, checklistChecks, reflectionChecks, adminChecks, memberChecks } from './maintenance/browser.mjs'

const root = resolve('.maintenance-results')
const runId = randomUUID()
const steps = []
let directory, journalDirectory, lock, browser, journal, config, accounts = [], interrupted = false
const safeCode = error => /^CHECK_[A-Z0-9_]+$/.test(error?.message || '') ? error.message : error?.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(error?.message || '') ? 'TIMEOUT' : 'BROWSER_OR_NETWORK_FAILURE'
async function step(name, run) {
  const start = Date.now()
  try { await run(); steps.push({ name, status: 'PASS', ms: Date.now() - start }); console.log(`PASS ${name}`) }
  catch (error) { steps.push({ name, status: 'FAIL', code: safeCode(error), ms: Date.now() - start }); console.error(`FAIL ${name}: ${safeCode(error)}`); throw error }
}
async function persist() {
  const target = journalDirectory || directory
  await writeFile(`${target}/recovery.tmp`, JSON.stringify(journal, null, 2), { mode: 0o600 })
  await rename(`${target}/recovery.tmp`, `${target}/recovery.json`)
}
async function guard() {
  check(!interrupted, 'INTERRUPTED')
  await verifyMode(config)
  for (const account of accounts) await accountGuard(config, account)
}
async function restore() {
  let failed = false
  for (const saved of journal.accounts) {
    try {
      await step(`${saved.role}: 기록 복원`, async () => {
        await verifyMode(config)
        await restoreAccount(config, accounts.find(account => account.userId === saved.userId), saved)
      })
    } catch { failed = true }
  }
  try {
    await step('생성한 빈 테스트 셀 정리', async () => {
      await verifyMode(config)
      const admin = accounts.find(account => account.role === 'admin')
      await accountGuard(config, admin)
      const cells = await rows(admin.db.from('cells').select('id,name').eq('community_id', config.communityId).in('name', journal.cellNames))
      for (const cell of cells) {
        const members = await rows(admin.db.from('community_memberships').select('id').eq('community_id', config.communityId).eq('cell_id', cell.id))
        check(members.length === 0, 'CLEANUP_CELL_HAS_MEMBERS')
        await rows(admin.db.from('cells').delete().eq('community_id', config.communityId).eq('id', cell.id).eq('name', cell.name).select('id').single())
      }
    })
  } catch { failed = true }
  journal.restored = !failed
  await persist()
  return !failed
}

async function main() {
  if (existsSync('.env.maintenance.local')) process.loadEnvFile('.env.maintenance.local')
  config = configuration(process.env)
  const argument = process.argv[2]
  check(process.argv.length <= 3 && (!argument || (argument.startsWith('--restore=') && uuid.test(argument.slice(10)))), 'ARGUMENT')
  await mkdir(root, { recursive: true, mode: 0o700 })
  lock = await open(`${root}/active.lock`, 'wx', 0o600)
  await lock.writeFile(String(process.pid))
  directory = `${root}/${runId}`
  await mkdir(directory, { mode: 0o700 })
  await step('서버 verify 확인', () => verifyMode(config))
  await step('두 계정의 ID·Test 소속·기존 역할·DB verify 확인', async () => {
    for (const credentials of config.accounts) accounts.push(await signIn(config, credentials))
  })
  if (argument) {
    const originalDir = `${root}/${argument.slice(10)}`
    const text = await readFile(`${originalDir}/recovery.json`, 'utf8')
    check(text.length <= 1000000, 'RECOVERY_SIZE')
    journal = JSON.parse(text)
    check(journal.version === 1 && journal.baseURL === config.baseURL && journal.supabaseURL === config.supabaseURL && journal.communityId === config.communityId && journal.accounts.length === 2 && new Set(journal.accounts.map(account => account.userId)).size === 2 && journal.accounts.every(saved => accounts.some(account => account.userId === saved.userId && account.role === saved.role)) && Array.isArray(journal.cellNames) && journal.cellNames.length === 3 && journal.cellNames.every(name => name.startsWith(`MAINT-${argument.slice(10)}-`)), 'RECOVERY_TARGET')
    journalDirectory = originalDir
    check(await restore(), 'RECOVERY_INCOMPLETE')
    return
  }
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === runId || !uuid.test(entry.name)) continue
    const file = `${root}/${entry.name}/recovery.json`
    if (existsSync(file)) check(JSON.parse(await readFile(file, 'utf8')).restored === true, 'PENDING_RECOVERY')
  }
  const date = koreanDate()
  journal = { version: 1, baseURL: config.baseURL, supabaseURL: config.supabaseURL, communityId: config.communityId, restored: false, accounts: [], cellNames: ['cell', 'renamed', 'forbidden'].map(name => `MAINT-${runId}-${name}`) }
  await step('변경 전 테스트 기록 저장', async () => {
    for (const account of accounts) journal.accounts.push(await snapshot(config, account, date))
    await persist()
  })
  browser = await chromium.launch({ headless: true })
  process.once('SIGINT', () => { interrupted = true; void browser?.close() })
  await step('비로그인 진입 차단', async () => {
    const response = await fetch(`${config.baseURL}/app/dashboard`, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
    check([303, 307].includes(response.status) && new URL(response.headers.get('location'), config.baseURL).pathname === '/maintenance', 'ANONYMOUS_ACCESS')
  })
  let failed = false
  try {
    for (const account of accounts) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Seoul', serviceWorkers: 'block' })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      page.setDefaultNavigationTimeout(20000)
      page.on('dialog', dialog => { if (dialog.type() !== 'confirm') void dialog.dismiss() })
      try {
        const saved = journal.accounts.find(value => value.userId === account.userId)
        await step(`${account.role}: 화면 로그인`, () => loginPage(page, config, account))
        await guard()
        await checklistChecks(page, config, account, saved, `MAINT-${runId}`, guard, step)
        await reflectionChecks(page, config, account, saved, `MAINT-${runId}`, guard, step, persist)
        if (account.role === 'admin') await adminChecks(page, config, account, journal.cellNames, guard, step)
        else await memberChecks(page, config, account, journal.cellNames[2], guard, step)
      } catch (error) {
        failed = true
        if (steps.at(-1)?.status !== 'FAIL') steps.push({ name: `${account.role}: 검사 흐름 중단`, status: 'FAIL', code: safeCode(error) })
      }
      finally { await context.close().catch(() => {}) }
    }
  } finally {
    await browser.close().catch(() => {})
    browser = null
    if (!await restore()) failed = true
    if (failed || interrupted) {
      journal.restored = false
      await persist()
      failed = true
    }
  }
  check(!failed, 'SUITE_FAILED')
}

try { await main() }
catch (error) {
  process.exitCode = 1
  console.error(`FAIL ${safeCode(error)}`)
  if (!steps.some(step => step.status === 'FAIL')) steps.push({ name: '실행 중단', status: 'FAIL', code: safeCode(error) })
} finally {
  if (browser) await browser.close().catch(() => {})
  if (directory) {
    const report = { runId, time: new Date().toISOString(), passed: !process.exitCode, steps, recoveryRequired: journal?.restored === false }
    await writeFile(`${directory}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 })
    await writeFile(`${directory}/report.md`, `# 점검 자동 테스트\n\n결과: ${report.passed ? 'PASS' : 'FAIL'}\n복원 필요: ${report.recoveryRequired ? '예' : '아니오'}\n\n| 검사 | 결과 | 코드 |\n|---|---|---|\n${steps.map(item => `| ${item.name} | ${item.status} | ${item.code || ''} |`).join('\n')}\n`, { mode: 0o600 })
    console.log(`보고서: ${directory}/report.md`)
  }
  if (lock) { await lock.close(); await unlink(`${root}/active.lock`) }
}
