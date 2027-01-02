export const MODULES = [
  { id: 'checklist', name: '영성생활 체크리스트', description: '일별 체크와 메모, 개인 항목, 기록 및 통계' },
  { id: 'reflection', name: '다짐/평가', description: '주간 다짐과 평가, 공동체 나눔' },
  { id: 'talent', name: '달란트', description: '체크 보상, 기간별 보너스와 주간 올체크 보상 (체크리스트 필요)' },
  { id: 'cell', name: '셀', description: '셀 구성과 배정, 우리 셀 구성원 보기' },
  { id: 'shepherd', name: '목양', description: '목자와 양 연결, 체크리스트 사용 시 연결된 회원의 기록 조회' },
  { id: 'prayer', name: '일천번제', description: '기간별 기도 시간 기록과 공동체 목표 달성 현황 (체크리스트 필요)' },
  { id: 'notifications', name: '알림', description: '공동체 공지와 기도 예약 알림 (기도는 일천번제 필요). 꺼도 설정은 보관되며 발송만 중지됩니다.' },
  { id: 'intercession', name: '중보기도', description: '공동체 기도제목 나눔과 중보기도 참여' },
  { id: 'notice', name: '공동체 공지 메모', description: '대시보드에서 공동체 안내문 보기' },
  { id: 'directory', name: '주소록', description: '공동체 구성원과 역할 보기' },
] as const

export type ModuleId = typeof MODULES[number]['id']

export function isModuleId(value: unknown): value is ModuleId {
  return MODULES.some(module => module.id === value)
}

export function hasModule(enabled: readonly string[], module: ModuleId): boolean {
  return enabled.includes(module) && (!['talent', 'prayer'].includes(module) || enabled.includes('checklist'))
}

export function canViewMemberHistory(enabled: readonly string[], viewer: {
  userId: string; role: string; cellId: string | null
}, target: { userId: string; cellId: string | null }, related: boolean): boolean {
  return hasModule(enabled, 'checklist') && (
    viewer.userId === target.userId || ['admin', 'sub_admin'].includes(viewer.role) ||
    (hasModule(enabled, 'cell') && !!viewer.cellId && viewer.cellId === target.cellId) ||
    (hasModule(enabled, 'shepherd') && related)
  )
}

export const COMMUNITY_NAV = [
  { href: '/app/dashboard', label: '대시보드' },
  { href: '/app/checklist', label: '체크리스트', module: 'checklist' },
  { href: '/app/history', label: '기록', module: 'checklist' },
  { href: '/app/reflection', label: '다짐/평가', module: 'reflection' },
  { href: '/app/cell', label: '우리 셀', module: 'cell' },
  { href: '/app/shepherd', label: '목양', module: 'shepherd' },
  { href: '/app/directory', label: '주소록', module: 'directory' },
  { href: '/app/prayer', label: '일천번제', module: 'prayer' },
  { href: '/app/intercession', label: '중보기도', module: 'intercession' },
  { href: '/app/settings', label: '내 정보' },
] satisfies { href: string; label: string; module?: ModuleId }[]

export function communityNav(enabled: readonly string[]) {
  return COMMUNITY_NAV.filter(item => !item.module || hasModule(enabled, item.module))
}
