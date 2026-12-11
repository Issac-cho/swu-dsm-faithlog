import { expect as playwrightExpect } from '@playwright/test'
import { check, record, reflection, rows, talentTotal } from './core.mjs'
const expect = playwrightExpect.configure({ timeout: 15000 })

export async function loginPage(page, config, account) {
  await page.goto(`${config.baseURL}/maintenance/login`)
  await page.getByLabel('이메일', { exact: true }).fill(account.email)
  await page.getByLabel('비밀번호', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: '검증 로그인', exact: true }).click()
  await expect(page).toHaveURL(`${config.baseURL}/app/dashboard`)
  await expect(page.getByText('서비스 점검 · 기능 검증 중입니다.', { exact: false })).toBeVisible()
  const context = page.locator('[data-maintenance-user]')
  check(await context.getAttribute('data-maintenance-user') === account.userId, 'BROWSER_USER_IDENTITY')
  check(await context.getAttribute('data-maintenance-community') === config.communityId && await context.getAttribute('data-maintenance-role') === account.role, 'BROWSER_MEMBERSHIP')
  check(await context.getAttribute('data-maintenance-supabase') === config.supabaseURL, 'BROWSER_PROJECT')
}

export async function checklistChecks(page, config, account, saved, marker, guard, step) {
  await page.goto(`${config.baseURL}/app/checklist?date=${saved.date}`)
  for (const item of saved.items) {
    check(await page.getByRole('checkbox', { name: item.name, exact: true }).getAttribute('id') === item.id, 'BROWSER_ITEM_IDENTITY')
  }
  const reading = saved.items.find(item => item.name === '통독')
  await step(`${account.role}: 체크 완료·해제와 달란트 원복`, async () => {
    const checkbox = page.getByRole('checkbox', { name: '통독', exact: true })
    for (const completed of [!reading.original.completed, reading.original.completed]) {
      await guard()
      await checkbox.setChecked(completed)
      await expect.poll(async () => (await record(account, reading.id, saved.date))?.completed).toBe(completed)
      await expect(checkbox).toBeEnabled()
      await page.reload()
      await expect(checkbox).toBeChecked({ checked: completed })
    }
    check(await talentTotal(config, account) === saved.total, 'TALENT_ROUND_TRIP')
  })
  for (const item of saved.items) {
    await step(`${account.role}: ${item.name} 메모 저장·재조회`, async () => {
      await guard()
      const input = page.getByRole('textbox', { name: `${item.name} 메모`, exact: true })
      const value = `${marker}-${item.name}`
      await input.fill(value)
      await input.blur()
      await expect.poll(async () => (await record(account, item.id, saved.date))?.memo).toBe(value)
      await expect(input).toBeEnabled()
      await page.reload()
      await expect(input).toHaveValue(value)
    })
  }
}

export async function reflectionChecks(page, config, account, saved, marker, guard, step, persist) {
  await page.goto(`${config.baseURL}/app/reflection`)
  const label = await page.getByText(/시작 주간$/).innerText()
  const date = label.match(/(\d{4})년\s*(\d{2})월\s*(\d{2})일/)
  check(date, 'BROWSER_WEEK')
  saved.week = `${date[1]}-${date[2]}-${date[3]}`
  const original = await reflection(config, account, saved.week)
  check(!original?.deleted_at, 'ARCHIVED_REFLECTION')
  saved.reflection = { commitment: original?.commitment ?? null, review: original?.review ?? null }
  await persist()
  for (const [type, name] of [['commitment', '주간 다짐'], ['review', '주간 평가']]) {
    await step(`${account.role}: ${name} 저장·재조회`, async () => {
      await guard()
      const input = page.getByRole('textbox', { name, exact: true })
      const value = `${marker}-${type}`
      await input.fill(value)
      await input.locator('..').getByRole('button', { name: '저장하기', exact: true }).click()
      await expect.poll(async () => (await reflection(config, account, saved.week))?.[type]).toBe(value)
      await expect(input).toBeEnabled()
      await page.reload()
      await expect(input).toHaveValue(value)
    })
  }
}

export async function adminChecks(page, config, account, names, guard, step) {
  const lookup = name => rows(account.db.from('cells').select('id,name').eq('community_id', config.communityId).eq('name', name).maybeSingle())
  await page.goto(`${config.baseURL}/app/admin?group=people&task=cells`)
  check(await page.locator('input[name="communityId"]').inputValue() === config.communityId, 'BROWSER_COMMUNITY')
  await step('admin: 셀 생성', async () => {
    await guard()
    await page.getByRole('textbox', { name: '새로운 셀 이름', exact: true }).fill(names[0])
    await page.locator('form').filter({ has: page.getByRole('textbox', { name: '새로운 셀 이름', exact: true }) }).getByRole('button', { name: '추가', exact: true }).click()
    await expect.poll(async () => !!await lookup(names[0])).toBe(true)
    await expect(page.getByRole('textbox', { name: '새로운 셀 이름', exact: true })).toHaveValue('')
    await page.reload()
    await expect(page.getByText(names[0], { exact: true })).toBeVisible()
  })
  await step('admin: 셀 이름 수정', async () => {
    await guard()
    const row = page.getByRole('listitem').filter({ has: page.getByText(names[0], { exact: true }) })
    await row.getByTitle('이름 수정', { exact: true }).click()
    const save = page.getByRole('button', { name: `${names[0]} 이름 저장`, exact: true })
    await save.locator('..').getByRole('textbox').fill(names[1])
    await save.click()
    await expect.poll(async () => !!await lookup(names[1])).toBe(true)
    await expect(save).toHaveCount(0)
    await page.reload()
    await expect(page.getByText(names[1], { exact: true })).toBeVisible()
  })
  await step('admin: 생성한 빈 셀 삭제', async () => {
    await guard()
    const row = page.getByRole('listitem').filter({ has: page.getByText(names[1], { exact: true }) })
    page.once('dialog', dialog => dialog.type() === 'confirm' ? dialog.accept() : dialog.dismiss())
    await row.getByTitle('셀 삭제', { exact: true }).click()
    await expect.poll(async () => await lookup(names[1])).toBe(null)
    await expect(page.getByText(names[1], { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(page.getByText(names[1], { exact: true })).toHaveCount(0)
  })
}

export async function memberChecks(page, config, account, forbiddenName, guard, step) {
  await step('member: 관리자 화면 접근 거절', async () => {
    await page.goto(`${config.baseURL}/app/admin`)
    await expect(page.getByText('관리자 권한이 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '새로운 셀 이름', exact: true })).toHaveCount(0)
  })
  await step('member: 직접 셀 생성 요청도 거절', async () => {
    await guard()
    const result = await account.db.from('cells').insert({ community_id: config.communityId, name: forbiddenName }).select('id')
    check(!!result.error, 'MEMBER_CELL_WRITE_ALLOWED')
  })
}
