'use client'

import type { ClientFailureType } from './error-record'
import { beginErrorRecovery } from './client-errors'

export const deploymentMessage = '화면과 서버의 버전이 달라 요청을 완료하지 못했을 수 있습니다. 현재 처리 상태를 확인한 뒤 다시 시도해주세요.'
export const assetMessage = '화면에 필요한 파일을 불러오지 못했습니다. 연결 상태를 확인한 뒤 새로고침해주세요. 새 버전 배포나 일시적인 통신 문제일 수 있습니다.'
export const inputLossMessage = '작성 중인 내용은 새로고침하면 사라질 수 있습니다.'
type Recovery = { reference: string; type: ClientFailureType }
let current: Recovery | null = null
const listeners = new Set<() => void>()
let confirmedReload = false

export const recoverySnapshot = () => current
export const serverRecoverySnapshot = () => null
export function subscribeRecovery(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function showRecovery(reference: string, type: ClientFailureType) {
  if (type !== 'deployment_mismatch' && type !== 'asset_load') return
  current = { reference, type }
  listeners.forEach(listener => listener())
}
export function dismissRecovery() {
  current = null
  listeners.forEach(listener => listener())
}

export const isConfirmedReload = () => confirmedReload
export function reloadPage(reference?: string) {
  if (!window.confirm('저장하지 않은 내용이 사라질 수 있습니다. 새로고침할까요?')) return
  if (reference) beginErrorRecovery(reference, 'reload')
  // The explicit confirmation replaces the existing dirty-form unload warning once.
  confirmedReload = true
  window.setTimeout(() => { confirmedReload = false }, 1000)
  window.location.reload()
}
