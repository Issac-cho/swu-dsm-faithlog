import 'server-only'
import { unstable_rethrow } from 'next/navigation'
import { failureKind, logServerFailure } from './server-errors'
import type { ErrorCategory, ActionFailureContext } from './error-record'

export type ActionError = {
  error: string
  code: ErrorCategory
  reference?: string
  success?: never
  id?: never
  data?: never
  redirectUrl?: never
}

// Only exact, application-owned messages may cross the server boundary.
const domainMessages: Record<string, readonly string[]> = {
  changeClosure: ['폐쇄 예정인 소속 공동체만 탈퇴할 수 있습니다.', '공동체 소속을 확인해주세요.', '공동체 관리자 또는 운영자 권한이 필요합니다.', '자동 삭제 작업이 준비되지 않았습니다.', '공동체 이름과 삭제 확인을 다시 확인해주세요.', '폐쇄 예정 시각이 지났거나 이미 삭제 중입니다.', '폐쇄 상태가 변경되었습니다. 다시 확인해주세요.', '운영자 권한이 필요합니다.'],
  submitInquiry: ['로그인이 필요합니다.', '제목과 본문을 확인해주세요.', '이미 사용 중인 요청입니다.', '잠시 후 다시 보내주세요. 문의는 1분 간격으로 보낼 수 있습니다.', '오늘 접수 한도에 도달했습니다. 내일 다시 보내주세요.'],
  savePost: ['운영자 권한이 필요합니다.', '제목과 본문을 확인해주세요.'],
  deleteDraft: ['운영자 권한이 필요합니다.', '초안만 삭제할 수 있습니다.'],
  readInquiry: ['운영자 권한이 필요합니다.', '문의를 찾을 수 없습니다.'],
  setContactPreference: ['운영자 권한이 필요합니다.', '수신 설정을 확인해주세요.'],
  saveChecklistAlarm: ['공동체 소속을 확인해주세요.', '시작 시각·주기·항목을 확인해주세요.', '체크리스트 사용이 중지되었습니다.'],
  setRankAlarmPreference: ['공동체 소속을 확인해주세요.', '수신 설정을 확인해주세요.', '공동체 순위 알림을 사용할 수 없습니다.'],
  saveRankAlarmSettings: ['관리자 권한이 없습니다.', '설정을 확인해주세요.', '알림·셀·달란트 기능을 켜주세요.'],
  mutateIntercession: ['공동체 접근 권한이 없습니다.', '공동체에서 이 기능의 사용을 중지했습니다.', '기도제목을 확인해주세요.', '기도제목을 찾을 수 없습니다.', '변경 권한이 없습니다.', '이미 사용 중인 요청입니다.'],
  updateCommunityNotice: ['관리자 권한이 없습니다.', '공동체에서 이 기능의 사용을 중지했습니다.', '공지 내용을 확인해주세요.'],
  updateCommunityTheme: ['관리자 권한이 없습니다.', '공동체를 찾을 수 없습니다.', '올바른 테마를 선택해주세요.'],
  createCommunityAction: ['로그인이 필요합니다.', '이미 소속된 공동체가 있습니다. 현재 소속을 확인해주세요.', '공동체 이름과 요청을 확인해주세요.', '이미 사용 중인 요청입니다. 현재 소속을 확인해주세요.'],
  toggleRecord: ['수정 가능한 기간이 아닙니다.', '공동체에서 이 기능의 사용을 중지했습니다.'],
  claimPerfectWeekBonus: ['로그인이 필요합니다.', '유효한 수령 대상 주간이 아닙니다.', '소속 공동체를 찾을 수 없습니다.', '초기화 이전 주간의 보상은 수령할 수 없습니다.', '달란트 기능 활성화 이전 주간의 보상은 수령할 수 없습니다.', '공동체에서 이 기능의 사용을 중지했습니다.', '해당 주의 기본 항목을 모두 완료해야 보상을 받을 수 있습니다.'],
  savePrayerRecord: ['일천번제를 찾을 수 없습니다.', '기도 기록 접근 권한이 없습니다.', '날짜와 기도 시간(하루 최대 24시간)을 확인해주세요.', '수정 가능한 기간이 아닙니다.'],
  savePrayerCampaign: ['관리자 권한 또는 모듈 설정을 확인해주세요.', '기간과 목표 시간을 확인해주세요.', '다른 일천번제 기간과 겹칠 수 없습니다.', '기록이 있는 날짜를 기간에서 제외할 수 없습니다.', '일천번제를 찾을 수 없습니다.'],
  updateCommunityModules: ['관리자 권한이 없습니다.', '유효하지 않은 기능 조합입니다.', '공동체를 찾을 수 없습니다.'],
  updateDashboardLayout: ['관리자 권한이 없습니다.', '공동체를 찾을 수 없습니다.'],
  savePrayerNotification: ['관리자 권한 또는 알림 모듈을 확인해주세요.', '일천번제와 체크리스트를 켜주세요.', '알림 입력을 확인해주세요.', '문구를 확인해주세요. 중복 문구는 사용할 수 없습니다.', '해당 공동체의 차수가 아닙니다.', '시작 시각과 알림 주기를 확인해주세요.'],
  saveNotificationPreference: ['공동체 소속을 확인해주세요.', '공동체에서 알림 사용을 중지했습니다.'],
  saveNotificationItem: ['로그인이 필요합니다.', '공동체 관리자 권한과 알림 모듈을 확인해주세요.', '운영자 권한과 대상을 확인해주세요.', '개인 예약을 확인해주세요.', '알림 종류를 확인해주세요.', '알림 입력을 확인해주세요.', '접근 권한이 없습니다.', '발송이 시작된 알림은 수정할 수 없습니다.', '미래 날짜와 시각을 선택해주세요.', '종료 날짜를 확인해주세요.', '활성 개인 예약은 최대 10개입니다.'],
  controlNotificationItem: ['접근 권한이 없습니다.', '활성 개인 예약은 최대 10개입니다.', '현재 상태에서는 실행할 수 없습니다.'],
  previewNotificationAudience: ['접근 권한이 없습니다.'],
  setExtraNotificationPreference: ['로그인이 필요합니다.', '공동체 소속을 확인해주세요.', '공동체에서 알림을 중지했습니다.', '수신 설정을 확인해주세요.'],
  resetCommunityTalents: ['관리자 권한이 없습니다.', '공동체에서 이 기능의 사용을 중지했습니다.', '공동체를 찾을 수 없습니다.'],
}

export function expectedActionError(message: string): ActionError {
  const error = message === 'Unauthorized' ? '로그인이 필요합니다.' : message === 'Not in a community' ? '소속 공동체가 없습니다.' : message
  const code = /로그인/.test(error) ? 'authentication' : /권한|사용을 중지|알림을 중지/.test(error) ? 'forbidden'
    : /찾을 수 없|없습니다.*소속|소속 공동체가 없/.test(error) ? 'not_found' : /이미|중복/.test(error) ? 'conflict' : 'validation'
  return { error, code }
}

export function isSignedOutError(error: { name?: string; code?: string }) {
  return error.name === 'AuthSessionMissingError' || ['session_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'bad_jwt', 'session_expired', 'user_not_found'].includes(error.code || '')
}

export function actionFailure(operation: string, error: unknown, context?: ActionFailureContext): ActionError {
  unstable_rethrow(error)
  const info = typeof error === 'object' && error !== null ? error as { name?: string; code?: string; message?: string; digest?: string; statusCode?: number } : {}
  if (info.code === 'APP_MAINTENANCE' || (info.code === 'P0001' && info.message === '서비스 점검 중입니다. 잠시 후 다시 이용해주세요.')) {
    return { error: '서비스 점검 중입니다. 잠시 후 다시 이용해주세요.', code: 'temporary' }
  }
  if (info.code === 'P0001' && info.message === '공동체 폐쇄 절차가 진행 중이므로 변경할 수 없습니다.') return { error: info.message, code: 'forbidden' }
  let result: ActionError
  if (context?.stage === 'auth.getUser' && isSignedOutError(info)) {
    result = { error: '로그인 상태를 확인할 수 없습니다. 다시 로그인한 뒤 이 화면에서 작업을 확인해주세요.', code: 'authentication' }
  } else if (['cron.send_push', 'device.test.send'].includes(operation) && [404, 410].includes(info.statusCode || 0)) {
    result = { error: '기기의 푸시 구독이 만료되었습니다. 다시 등록해주세요.', code: 'not_found' }
  } else if (info.code === 'P0001' && domainMessages[operation]?.includes(info.message || '')) {
    result = expectedActionError(info.message!)
  } else if (operation === 'login' && info.code === 'invalid_credentials') {
    result = { error: '이메일 또는 비밀번호를 확인해주세요.', code: 'authentication' }
  } else if (operation === 'login' && info.code === 'email_not_confirmed') {
    result = expectedActionError('이메일 인증을 완료한 후 로그인해주세요.')
  } else if (operation === 'signup' && ['user_already_exists', 'email_exists', 'phone_exists'].includes(info.code || '')) {
    result = { error: '이미 가입된 정보입니다. 기존 계정으로 로그인해주세요.', code: 'conflict' }
  } else if (operation === 'signup' && ['weak_password', 'email_address_invalid'].includes(info.code || '')) {
    result = expectedActionError('이메일 형식과 비밀번호 조건을 확인해주세요.')
  } else if (info.code === '23505') {
    result = { error: '이미 처리되었거나 같은 항목이 있습니다. 현재 목록을 확인해주세요.', code: 'conflict' }
  } else if (info.code === '23503') {
    result = { error: '관련 항목이 변경되었거나 사용 중입니다. 최신 상태를 확인해주세요.', code: 'conflict' }
  } else if (['22P02', '22007', '22008', '23514'].includes(info.code || '')) {
    result = { error: '입력 형식과 허용 범위를 확인해주세요.', code: 'validation' }
  } else {
    const kind = info.digest?.startsWith('FL-configuration-') ? 'configuration'
      : info.digest?.startsWith('FL-temporary-') ? 'temporary' : failureKind(error)
    result = { error: kind === 'configuration' ? '서비스 설정을 확인해야 합니다. 운영자에게 문의해주세요.' : '요청 결과를 확인하지 못했습니다. 입력은 유지하고 현재 상태를 확인한 뒤 다시 시도해주세요.', code: kind }
  }
  if (context?.mutationOutcome === 'succeeded') {
    result = { ...result, error: '저장은 완료되었지만 화면 갱신에 실패했습니다. 현재 목록을 다시 확인해주세요.' }
  } else if (context?.intent === 'read' && ['temporary', 'unexpected'].includes(result.code)) {
    result = { ...result, error: '정보를 불러오지 못했습니다. 잠시 후 다시 조회해주세요.' }
  }
  const reference = logServerFailure(operation, error, info.digest?.startsWith('FL-') ? info.digest : undefined, undefined, { code: result.code, message: result.error }, context)
  return { ...result, reference, error: `${result.error} (문의 번호: ${reference})` }
}
