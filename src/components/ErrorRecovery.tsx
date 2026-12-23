'use client'

import { useEffect, useState } from 'react'
import { beginErrorRecovery, clientFailureType, reportClientError } from '@/lib/client-errors'
import { reloadPage, assetMessage, inputLossMessage } from '@/lib/page-recovery'
import { clientErrorCategory, networkFailureMessage, validReference } from '@/lib/error-record'

export default function ErrorRecovery({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const [clientReference] = useState(() => `FL-${clientErrorCategory({ operation: 'browser.render', failureType: clientFailureType(error) })}-${crypto.randomUUID()}`)
  useEffect(() => {
    reportClientError('browser.render', error, clientReference)
  }, [error, clientReference])
  const reference = error.digest || clientReference
  const recoveryReference = validReference(error.digest) ? error.digest : clientReference
  const configuration = reference?.startsWith('FL-configuration-')
  const type = clientFailureType(error)
  const networkMessage = networkFailureMessage(type)
  const reload = !configuration && (type === 'asset_load' || type === 'deployment_mismatch')
  const message = configuration ? '서비스 설정을 확인해야 합니다. 아래 문의 번호를 운영자에게 전달해주세요.'
    : type === 'asset_load' ? assetMessage
      : type === 'deployment_mismatch' ? '화면과 서버의 버전이 달라 화면을 표시하지 못했을 수 있습니다. 새로고침해 최신 화면을 불러와주세요.'
        : networkMessage || '일시적인 연결 문제이거나 서비스 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.'
  return <section role="alert" style={{ maxWidth: 520, margin: '12vh auto', padding: 24, fontFamily: 'system-ui, sans-serif', lineHeight: 1.7 }}>
    <h1 style={{ fontSize: 24, fontWeight: 700 }}>정보를 불러오지 못했습니다</h1>
    <p>{message}</p>
    {reload && <p>{inputLossMessage}</p>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginTop: 24 }}>
      <button type="button" onClick={() => { if (reload) reloadPage(recoveryReference); else { beginErrorRecovery(recoveryReference, 'retry'); retry() } }} style={{ padding: '10px 18px', border: '1px solid currentColor', borderRadius: 8, cursor: 'pointer' }}>{reload ? '새로고침' : networkMessage && !configuration ? '연결 확인 후 다시 불러오기' : '다시 시도'}</button>
      <a href="/app/dashboard">홈으로 이동</a>
    </div>
    {reference && <p style={{ marginTop: 24, fontSize: 12, overflowWrap: 'anywhere' }}>문의 번호: {reference}</p>}
  </section>
}
