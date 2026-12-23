'use client'

import { useSyncExternalStore } from 'react'
import { recoverySnapshot, serverRecoverySnapshot, subscribeRecovery, dismissRecovery, reloadPage, deploymentMessage, assetMessage, inputLossMessage } from '@/lib/page-recovery'

export default function ActionRecovery() {
  const recovery = useSyncExternalStore(subscribeRecovery, recoverySnapshot, serverRecoverySnapshot)
  if (!recovery) return null
  return <aside role="alert" aria-label="요청 복구 안내" className="fixed inset-x-3 bottom-24 z-[100] mx-auto max-h-[60dvh] max-w-lg overflow-auto rounded-xl border bg-background p-4 text-sm shadow-lg">
    <h2 className="font-semibold">화면을 새로 불러와주세요</h2>
    <p className="mt-2">{recovery.type === 'asset_load' ? assetMessage : deploymentMessage}</p>
    <p className="mt-2">{inputLossMessage} 새로고침해도 이전 요청을 자동으로 다시 실행하지 않습니다.</p>
    <div className="mt-3 flex flex-wrap gap-3">
      <button type="button" className="min-h-11 rounded-md border px-4" onClick={() => reloadPage(recovery.reference)}>새로고침</button>
      <button type="button" className="min-h-11 rounded-md border px-4" onClick={dismissRecovery}>닫기</button>
    </div>
    <p className="mt-2 break-all text-xs text-muted-foreground">문의 번호: {recovery.reference}</p>
  </aside>
}
