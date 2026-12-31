import { hasModule, type ModuleId } from './community-modules'

export const DASHBOARD_CARDS = [
  { id: 'notice', title: '공동체 공지', description: '관리자가 작성한 공동체 안내문', requires: ['notice'] },
  { id: 'today', title: '오늘의 체크리스트', description: '오늘의 체크 현황과 작성 버튼', requires: ['checklist'] },
  { id: 'weekly', title: '주간 달성률', description: '이번 주 진행률과 달란트 사용 시 올체크 보상', requires: ['checklist'] },
  { id: 'commitment', title: '이번 주 다짐', description: '나의 주간 다짐과 다짐/평가 이동 버튼', requires: ['reflection'] },
  { id: 'ranking', title: '공동체 셀 랭킹', description: '셀별 누적 달란트 순위', requires: ['cell', 'talent'] },
  { id: 'cell', title: '우리 셀 바로가기', description: '우리 셀 화면으로 이동', requires: ['cell'] },
  { id: 'shepherd', title: '목양 바로가기', description: '목양 화면으로 이동', requires: ['shepherd'] },
  { id: 'directory', title: '주소록 바로가기', description: '주소록 화면으로 이동', requires: ['directory'] },
] as const satisfies readonly { id: string; title: string; description: string; requires: readonly ModuleId[] }[]

export type DashboardCardId = typeof DASHBOARD_CARDS[number]['id']
export type DashboardLayout = { id: DashboardCardId; visible: boolean }[]

export function defaultDashboardLayout(): DashboardLayout {
  return DASHBOARD_CARDS.map((card, index) => ({ id: card.id, visible: index < 5 }))
}

export function isDashboardLayout(value: unknown): value is DashboardLayout {
  return Array.isArray(value) && value.length === DASHBOARD_CARDS.length &&
    value.every(item => item !== null && typeof item === 'object' &&
      Object.keys(item).length === 2 && typeof item.visible === 'boolean' &&
      DASHBOARD_CARDS.some(card => card.id === item.id)) &&
    new Set(value.map(item => item.id)).size === DASHBOARD_CARDS.length
}

export function cardAvailable(id: DashboardCardId, modules: readonly string[]): boolean {
  return DASHBOARD_CARDS.find(card => card.id === id)!.requires.every(module => hasModule(modules, module))
}

export function visibleDashboardCards(layout: DashboardLayout, modules: readonly string[]) {
  return layout.filter(card => card.visible && cardAvailable(card.id, modules)).map(card => card.id)
}

export function moveDashboardCard(layout: DashboardLayout, index: number, direction: -1 | 1): DashboardLayout {
  const next = index + direction
  if (index < 0 || index >= layout.length || next < 0 || next >= layout.length) return layout
  const result = [...layout]
  ;[result[index], result[next]] = [result[next], result[index]]
  return result
}
