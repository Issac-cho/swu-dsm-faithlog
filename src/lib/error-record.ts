import { validBrowserDiagnostics, validTelemetryId, type BrowserDiagnostics } from './error-telemetry'

export const CLIENT_ACTION_NAMES = [
  'addCustomItem', 'assignShepherd', 'assignUserToCell', 'changeMemberRole', 'claimPerfectWeekBonus',
  'contactPost', 'contactPosts', 'controlNotificationItem', 'createBonusPolicy', 'createCell',
  'createCommunityAction', 'deleteBonusPolicy', 'deleteCell', 'deleteCustomItem', 'deleteDraft',
  'inquiryList', 'joinCommunityAction', 'leaveCommunity', 'login', 'logout',
  'previewNotificationAudience', 'readInquiry', 'removeMember', 'removeShepherd', 'renameCell',
  'resetCommunityTalents', 'saveChecklistAlarm', 'saveNotificationItem', 'saveNotificationPreference', 'savePost',
  'savePrayerCampaign', 'savePrayerNotification', 'savePrayerRecord', 'saveRankAlarmSettings', 'saveReflection',
  'searchCommunities', 'setContactPreference', 'setExtraNotificationPreference', 'setRankAlarmPreference', 'signup',
  'submitInquiry', 'mutateIntercession', 'toggleRecord', 'updateCommunityModules', 'updateCommunityNotice', 'updateCommunityPassword', 'updateCommunityTheme',
  'updateDashboardLayout', 'updateProfile', 'updateRecordMemo', 'updateTalentPolicy'
] as const
export type ClientActionName = typeof CLIENT_ACTION_NAMES[number]
export const CLIENT_FAILURE_TYPES = ['offline', 'network_error', 'timeout', 'aborted', 'deployment_mismatch', 'unexpected_response', 'asset_load', 'server_error', 'unknown'] as const
export type ClientFailureType = typeof CLIENT_FAILURE_TYPES[number]
export function networkFailureMessage(type?: ClientFailureType) {
  if (type === 'offline') return '브라우저가 오프라인 상태입니다. Wi-Fi 또는 모바일 데이터 연결을 확인해주세요.'
  if (type === 'network_error') return '서버와 통신하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.'
  if (type === 'timeout') return '서버의 응답을 기다리는 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.'
  return undefined
}
export const clientFailureLabels: Record<ClientFailureType, string> = { offline: '기기 오프라인', network_error: '네트워크 응답 유실', timeout: '시간 초과', aborted: '요청 중단', deployment_mismatch: '배포 버전 불일치 가능성', unexpected_response: '예상하지 못한 응답', asset_load: '화면 파일 로드 실패', server_error: '서버 오류 응답', unknown: '상세 유형 미확인' }

export const ERROR_CATEGORIES = ['validation', 'authentication', 'forbidden', 'not_found', 'conflict', 'temporary', 'configuration', 'unexpected'] as const
export type ErrorCategory = typeof ERROR_CATEGORIES[number]
export const ERROR_SOURCES = ['server', 'action', 'api', 'job', 'middleware', 'browser'] as const
export type ErrorSource = typeof ERROR_SOURCES[number]
export type ActionFailureContext = {
  intent: 'read' | 'write'
  stage: 'client.create' | 'auth.getUser' | 'authorization' | 'db.read' | 'db.mutation' | 'cache.revalidate'
  mutationOutcome: 'not_started' | 'unknown' | 'succeeded'
  hasSessionCookie?: boolean
}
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
  connectionCodes?: string[]
  action?: ClientActionName
  failureType?: ClientFailureType
  serverDeploymentId?: string
  collectorDeploymentId?: string
  errorName?: string
  context?: ActionFailureContext & {
    mutationAttempted: boolean
    errorSource: 'supabase.auth' | 'supabase.db' | 'application'
    statusOrigin: 'sdk' | 'upstream' | 'unknown'
    requiresReauthentication: boolean
    retryPolicy: 'reauthenticate' | 'check_state' | 'manual'
  }
}

export const sourceLabels: Record<ErrorSource, string> = { server: '서버 화면', action: '서버 작업', api: 'API', job: '예약 작업', middleware: '세션 갱신', browser: '브라우저' }
export const categoryLabels: Record<ErrorCategory, string> = { validation: '입력 조건', authentication: '로그인', forbidden: '접근 제한', not_found: '대상 없음', conflict: '중복·상태 충돌', temporary: '일시 장애', configuration: '서버 설정', unexpected: '예상 밖 오류' }
export const validReference = (value: unknown): value is string => typeof value === 'string' && /^FL-(?:temporary|configuration|unexpected)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
export const errorSeverity = (category: ErrorCategory) => ['temporary', 'configuration', 'unexpected'].includes(category) ? 'error' as const : 'warning' as const

// Keep route structure without recording resource IDs, query strings or user-supplied path text.
const routeParts = new Set(['app', 'api', 'auth', 'login', 'signup', 'install', 'dashboard', 'checklist', 'history', 'reflection', 'intercession', 'cell', 'shepherd', 'directory', 'settings', 'admin', 'operator', 'analytics', 'community', 'communities', 'create', 'join', 'users', 'manage', 'notifications', 'detail', 'open', 'unavailable', 'device', 'cron', 'errors', 'callback'])
export function safeErrorRoute(path: string) {
  return '/' + path.split(/[?#]/)[0].split('/').filter(Boolean).slice(0, 12)
    .map(part => routeParts.has(part) ? part : ':id').join('/')
}

export const CLIENT_ERROR_OPERATIONS = ['browser.action', 'browser.render', 'browser.runtime', 'browser.unhandled_rejection'] as const
export type ClientErrorReport = { reference: string; digest?: string; timestamp: string; operation: typeof CLIENT_ERROR_OPERATIONS[number]; route: string; code?: string; action?: ClientActionName; failureType?: ClientFailureType; reportId?: string; diagnostics?: BrowserDiagnostics }
export type ClientRecoveryReport = {
  kind: 'recovery'; eventId: string; reference: string; timestamp: string; pageId: string; attemptId: string
  method: 'retry' | 'reload' | 'action_retry'
  outcome: 'started' | 'error_again' | 'page_rendered' | 'action_succeeded' | 'action_rejected' | 'redirected' | 'left_page'
  diagnostics?: BrowserDiagnostics
}
export function validClientRecovery(value: unknown): value is ClientRecoveryReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.keys(v).every(key => ['kind', 'eventId', 'reference', 'timestamp', 'pageId', 'attemptId', 'method', 'outcome', 'diagnostics'].includes(key))
    && v.kind === 'recovery' && validReference(v.reference) && validTelemetryId(v.eventId) && validTelemetryId(v.pageId) && validTelemetryId(v.attemptId)
    && typeof v.timestamp === 'string' && Number.isFinite(Date.parse(v.timestamp)) && Date.parse(v.timestamp) >= Date.now() - 86400000 && Date.parse(v.timestamp) <= Date.now() + 60000
    && ['retry', 'reload', 'action_retry'].includes(String(v.method))
    && ['started', 'error_again', 'page_rendered', 'action_succeeded', 'action_rejected', 'redirected', 'left_page'].includes(String(v.outcome))
    && (v.method === 'action_retry' ? v.outcome !== 'page_rendered' : !['action_succeeded', 'action_rejected', 'redirected'].includes(String(v.outcome)))
    && (v.diagnostics === undefined || validBrowserDiagnostics(v.diagnostics))
}
export function clientErrorCategory(report: Pick<ClientErrorReport, 'operation' | 'code' | 'failureType'>): 'temporary' | 'unexpected' {
  return report.operation === 'browser.action' || report.code === 'offline' || networkFailureMessage(report.failureType) ? 'temporary' : 'unexpected'
}
export function validClientError(value: unknown): value is ClientErrorReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.keys(v).every(key => ['reference', 'digest', 'timestamp', 'operation', 'route', 'code', 'action', 'failureType', 'reportId', 'diagnostics'].includes(key))
    && validReference(v.reference) && typeof v.timestamp === 'string' && Number.isFinite(Date.parse(v.timestamp))
    && Date.parse(v.timestamp) >= Date.now() - 86400000 && Date.parse(v.timestamp) <= Date.now() + 60000
    && CLIENT_ERROR_OPERATIONS.includes(v.operation as ClientErrorReport['operation'])
    && typeof v.route === 'string' && v.route.length <= 180 && v.route.startsWith('/') && v.route === safeErrorRoute(v.route)
    && (v.action === undefined || v.operation === 'browser.action' && CLIENT_ACTION_NAMES.includes(v.action as ClientActionName))
    && (v.failureType === undefined || CLIENT_FAILURE_TYPES.includes(v.failureType as ClientFailureType))
    && (v.reportId === undefined || validTelemetryId(v.reportId))
    && (v.diagnostics === undefined || validTelemetryId(v.reportId) && validBrowserDiagnostics(v.diagnostics))
    && (v.digest === undefined || typeof v.digest === 'string' && (/^\d{1,20}$/.test(v.digest) || validReference(v.digest)))
    && (v.code === undefined || ['TypeError', 'ReferenceError', 'SyntaxError', 'ChunkLoadError', 'Error', 'offline'].includes(String(v.code)))
}
