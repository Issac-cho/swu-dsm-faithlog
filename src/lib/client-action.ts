'use client'

import type { ActionError } from './action-errors'
import { beginActionRecovery, finishActionRecovery, clientFailureType, reportClientError } from './client-errors'
import { elapsed } from './browser-diagnostics'
import { showRecovery, deploymentMessage, assetMessage, inputLossMessage } from './page-recovery'
import { networkFailureMessage, type ClientActionName } from './error-record'

// A lost response does not prove that the server rolled back. Never retry writes automatically.
export async function callAction<T>(action: ClientActionName, run: () => Promise<T>): Promise<T | ActionError> {
  const started = Date.now()
  beginActionRecovery(action)
  try {
    const result = await run()
    finishActionRecovery(action, result && typeof result === 'object' && 'error' in result && result.error ? 'action_rejected' : 'action_succeeded')
    return result
  } catch (error) {
    const digest = typeof error === 'object' && error !== null && 'digest' in error ? error.digest : undefined
    if (typeof digest === 'string' && /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(digest)) { finishActionRecovery(action, 'redirected'); throw error }
    const reference = reportClientError('browser.action', error, undefined, action, { kind: 'server_action', measurement: 'action_total', durationMs: elapsed(started), httpStatus: null, serverDeploymentId: 'unknown' })
    const type = clientFailureType(error)
    if (type === 'deployment_mismatch' || type === 'asset_load') {
      showRecovery(reference, type)
      return { error: `${type === 'asset_load' ? assetMessage : deploymentMessage} ${inputLossMessage} (문의 번호: ${reference})`, code: 'temporary', reference }
    }
    const guidance = networkFailureMessage(type)
    return { error: `${guidance ? guidance + ' ' : ''}요청 결과를 확인하지 못했습니다. 입력은 유지됩니다. 새로고침해 처리 여부를 확인한 뒤 다시 시도해주세요. (문의 번호: ${reference})`, code: 'temporary', reference }
  }
}
