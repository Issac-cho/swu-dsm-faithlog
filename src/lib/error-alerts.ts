import { validReference } from './error-record'

const operations: Record<string, string> = {
  claimPerfectWeekBonus: '주간 올체크 보상', toggleRecord: '체크리스트', updateRecordMemo: '메모 저장',
  saveReflection: '다짐·평가', savePrayerRecord: '기도 기록', deleteCell: '셀 삭제', createCell: '셀 추가',
  resetCommunityTalents: '달란트 초기화', updateTalentPolicy: '달란트 정책',
}
const categories: Record<string, string> = { configuration: '서버 설정 오류', temporary: '일시 장애', unexpected: '예상 밖 오류' }

export type ErrorAlertJob = {
  id: string; token: string; endpoint: string; keys: unknown; expires_at: string; round: string;
  reference: string; operation: string; category: string; browser: boolean;
  occurrences: number; occurred_at: string; phase: 'first' | 'summary'
}

export function errorAlertPath(reference: string) {
  return validReference(reference) ? `/app/operator/analytics?days=30&q=${encodeURIComponent(reference)}#error-records` : '/app/operator/analytics#error-records'
}

export function errorAlertPayload(job: ErrorAlertJob) {
  const time = new Date(job.occurred_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const feature = Object.hasOwn(operations, job.operation) ? operations[job.operation] : '서비스 처리'
  const category = Object.hasOwn(categories, job.category) ? categories[job.category] : '예상 밖 오류'
  return {
    title: job.phase === 'summary' ? 'FaithLog 반복 오류 요약' : 'FaithLog 오류 감지',
    body: `${time} (한국 시간) · ${job.browser ? '브라우저에서 보고됨 · 결과 확인 필요' : `${feature} · ${category}`} · ${job.occurrences}건\n문의 번호: ${validReference(job.reference) ? job.reference : '확인 필요'}`,
    url: errorAlertPath(job.reference), tag: `error-alert-${job.round}`, expiresAt: job.expires_at,
  }
}
