'use client'

import type { ActionError } from './action-errors'
import { clientFailureType, reportClientError } from './client-errors'
import { showRecovery, deploymentMessage, assetMessage, inputLossMessage } from './page-recovery'
import type { ClientActionName } from './error-record'

// A lost response does not prove that the server rolled back. Never retry writes automatically.
export async function callAction<T>(action: ClientActionName, run: () => Promise<T>): Promise<T | ActionError> {
  try {
    return await run()
  } catch (error) {
    const digest = typeof error === 'object' && error !== null && 'digest' in error ? error.digest : undefined
    if (typeof digest === 'string' && /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(digest)) throw error
    const reference = reportClientError('browser.action', error, undefined, action)
    const type = clientFailureType(error)
    if (type === 'deployment_mismatch' || type === 'asset_load') {
      showRecovery(reference, type)
      return { error: `${type === 'asset_load' ? assetMessage : deploymentMessage} ${inputLossMessage} (문의 번호: ${reference})`, code: 'temporary', reference }
    }
    return { error: `요청 결과를 확인하지 못했습니다. 입력은 유지됩니다. 새로고침해 처리 여부를 확인한 뒤 다시 시도해주세요. (문의 번호: ${reference})`, code: 'temporary', reference }
  }
}
