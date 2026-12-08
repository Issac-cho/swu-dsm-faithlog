'use client'

import { useEffect, useState } from 'react'
import { reportClientError } from '@/lib/client-errors'

export default function ErrorRecovery({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const [clientReference] = useState(() => `FL-unexpected-${crypto.randomUUID()}`)
  useEffect(() => {
    reportClientError('browser.render', error, clientReference)
  }, [error, clientReference])
  const reference = error.digest || clientReference
  const configuration = reference?.startsWith('FL-configuration-')
  return <section role="alert" style={{ maxWidth: 520, margin: '12vh auto', padding: 24, fontFamily: 'system-ui, sans-serif', lineHeight: 1.7 }}>
    <h1 style={{ fontSize: 24, fontWeight: 700 }}>정보를 불러오지 못했습니다</h1>
    <p>{configuration ? '서비스 설정을 확인해야 합니다. 아래 문의 번호를 운영자에게 전달해주세요.' : '일시적인 연결 문제이거나 서비스 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.'}</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginTop: 24 }}>
      <button type="button" onClick={retry} style={{ padding: '10px 18px', border: '1px solid currentColor', borderRadius: 8, cursor: 'pointer' }}>다시 시도</button>
      <a href="/app/dashboard">홈으로 이동</a>
    </div>
    {reference && <p style={{ marginTop: 24, fontSize: 12, overflowWrap: 'anywhere' }}>문의 번호: {reference}</p>}
  </section>
}
