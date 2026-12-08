export const ERROR_CATEGORIES = ['validation', 'authentication', 'forbidden', 'not_found', 'conflict', 'temporary', 'configuration', 'unexpected'] as const
export type ErrorCategory = typeof ERROR_CATEGORIES[number]
export const ERROR_SOURCES = ['server', 'action', 'api', 'job', 'middleware', 'browser'] as const
export type ErrorSource = typeof ERROR_SOURCES[number]
export type ErrorRecord = {
  version: 1
  event: 'application_error'
  reference: string
  digest?: string
  timestamp: string
  source: ErrorSource
  category: ErrorCategory
  severity: 'warning' | 'error'
  operation: string
  route?: string
  code?: string
  status?: number
  publicMessage?: string
  message?: string
  details?: string
  hint?: string
  cause?: string
  stack?: string[]
}

export const sourceLabels: Record<ErrorSource, string> = { server: '서버 화면', action: '저장·삭제', api: 'API', job: '예약 작업', middleware: '세션 갱신', browser: '브라우저' }
export const categoryLabels: Record<ErrorCategory, string> = { validation: '입력 조건', authentication: '로그인', forbidden: '접근 제한', not_found: '대상 없음', conflict: '중복·상태 충돌', temporary: '일시 장애', configuration: '서버 설정', unexpected: '예상 밖 오류' }
export const validReference = (value: unknown): value is string => typeof value === 'string' && /^FL-(?:temporary|configuration|unexpected)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
export const errorSeverity = (category: ErrorCategory) => ['temporary', 'configuration', 'unexpected'].includes(category) ? 'error' as const : 'warning' as const

// Keep route structure without recording resource IDs, query strings or user-supplied path text.
const routeParts = new Set(['app', 'api', 'auth', 'login', 'signup', 'install', 'dashboard', 'checklist', 'history', 'reflection', 'cell', 'shepherd', 'directory', 'settings', 'admin', 'operator', 'analytics', 'community', 'communities', 'create', 'join', 'users', 'manage', 'notifications', 'detail', 'open', 'unavailable', 'device', 'cron', 'errors', 'callback'])
export function safeErrorRoute(path: string) {
  return '/' + path.split(/[?#]/)[0].split('/').filter(Boolean).slice(0, 12)
    .map(part => routeParts.has(part) ? part : ':id').join('/')
}

export const CLIENT_ERROR_OPERATIONS = ['browser.action', 'browser.render', 'browser.runtime', 'browser.unhandled_rejection'] as const
export type ClientErrorReport = { reference: string; digest?: string; timestamp: string; operation: typeof CLIENT_ERROR_OPERATIONS[number]; route: string; code?: string }
export function validClientError(value: unknown): value is ClientErrorReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.keys(v).every(key => ['reference', 'digest', 'timestamp', 'operation', 'route', 'code'].includes(key))
    && validReference(v.reference) && typeof v.timestamp === 'string' && Number.isFinite(Date.parse(v.timestamp))
    && Date.parse(v.timestamp) >= Date.now() - 86400000 && Date.parse(v.timestamp) <= Date.now() + 60000
    && CLIENT_ERROR_OPERATIONS.includes(v.operation as ClientErrorReport['operation'])
    && typeof v.route === 'string' && v.route.length <= 180 && v.route.startsWith('/') && v.route === safeErrorRoute(v.route)
    && (v.digest === undefined || typeof v.digest === 'string' && (/^\d{1,20}$/.test(v.digest) || validReference(v.digest)))
    && (v.code === undefined || ['TypeError', 'ReferenceError', 'SyntaxError', 'ChunkLoadError', 'Error', 'offline'].includes(String(v.code)))
}
