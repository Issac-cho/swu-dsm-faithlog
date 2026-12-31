import { hasModule, type ModuleId } from './community-modules'

export const ADMIN_GROUPS = [
  { id: 'community', title: '공동체 설정', description: '가입 암호와 사용 기능', tasks: [
    { id: 'password', title: '가입 암호' }, { id: 'modules', title: '사용 기능' },
  ] },
  { id: 'appearance', title: '화면 꾸미기', description: '테마 색상과 대시보드 구성', tasks: [
    { id: 'theme', title: '테마 색상' }, { id: 'dashboard', title: '대시보드 구성' },
  ] },
  { id: 'people', title: '구성원 관리', description: '구성원·권한, 셀과 목자·양', tasks: [
    { id: 'members', title: '구성원·권한' }, { id: 'cells', title: '셀', module: 'cell' },
    { id: 'shepherd', title: '목자·양', module: 'shepherd' },
  ] },
  { id: 'talents', title: '달란트 관리', description: '기본 정책, 보너스와 전체 초기화', tasks: [
    { id: 'policies', title: '기본 정책·보너스', module: 'talent' },
    { id: 'reset', title: '전체 초기화', module: 'talent' },
  ] },
  { id: 'messages', title: '공지·알림', description: '공동체 공지와 알림 설정', tasks: [
    { id: 'notice', title: '대시보드 공지', module: 'notice' }, { id: 'announcements', title: '공동체 공지 알림' }, { id: 'notifications', title: '알림 설정' },
    { id: 'rank-alarms', title: '셀 경쟁 알림', module: 'cell' },
  ] },
  { id: 'prayer', title: '일천번제', description: '회차·기간·공동체 목표 설정', tasks: [
    { id: 'prayer', title: '회차·기간·목표 설정', module: 'prayer' },
  ] },
] satisfies { id: string; title: string; description: string; tasks: { id: string; title: string; module?: ModuleId }[] }[]

export type AdminQuery = { group?: string | string[]; task?: string | string[] }

export function adminGroups(modules: ModuleId[], storedNotification: boolean, canClose = false) {
  return ADMIN_GROUPS.map(group => ({ ...group, tasks: [...group.tasks, ...(canClose && group.id === 'community' ? [{ id: 'closure', title: '공동체 폐쇄' }] : [])].filter(task => {
    if (task.id === 'notifications') return hasModule(modules, 'notifications') || storedNotification
    return !task.module || hasModule(modules, task.module)
  }) })).filter(group => group.tasks.length > 0)
}

export function adminHref(base: string, group?: string, task?: string) {
  const query = new URLSearchParams()
  if (group) query.set('group', group)
  if (task) query.set('task', task)
  return base + (query.size ? '?' + query.toString() : '')
}
