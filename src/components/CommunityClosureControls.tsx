'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { closureFrozen, closureTime, type ClosureStatus } from '@/lib/community-closure'
import { changeClosure } from '@/app/app/community/closure/actions'

export default function CommunityClosureControls({ community, status, operator = false }: { community: string; status: ClosureStatus; operator?: boolean }) {
  const [name, setName] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [scheduleId] = useState(() => crypto.randomUUID())
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const frozen = closureFrozen(status)
  function run(action: 'schedule' | 'cancel' | 'retry' | 'leave') {
    if (pending) return
    if (action === 'cancel' && !window.confirm('폐쇄 예약을 취소하고 공동체 이용을 재개할까요?')) return
    if (action === 'leave' && !window.confirm('이 공동체에서 탈퇴할까요? 탈퇴 후에는 기록 열람과 폐쇄 예약 취소 권한을 잃게 됩니다.')) return
    setError(''); setNotice('')
    startTransition(async () => {
      try {
        const result = await changeClosure(community, action, action === 'schedule' ? scheduleId : status.requestId || crypto.randomUUID(), name, confirmed)
        if (result.error) { setError(result.error); return }
        setName(''); setConfirmed(false)
        if (action === 'leave') { router.push('/app/community/join'); router.refresh(); return }
        setNotice(action === 'schedule' ? '폐쇄가 예약되었습니다.' : action === 'cancel' ? '폐쇄 예약을 취소했습니다.' : '재시도를 요청했습니다.')
        router.refresh()
      } catch { setError('처리 결과를 확인하지 못했습니다. 현재 상태를 새로 확인해주세요.') }
    })
  }
  return <section data-closure-controls className="space-y-4 rounded-xl border border-destructive/30 bg-card p-4" aria-busy={pending}>
    <h2 className="text-lg font-semibold">공동체 폐쇄</h2>
    <p className="break-words font-medium">{status.name || '폐쇄된 공동체'}</p>
    <p className="break-all text-xs text-muted-foreground">공동체 ID: {community}</p>
    {!status.canManage ? <p>공동체 관리자와 운영자만 폐쇄를 예약하거나 취소할 수 있습니다.</p> : <>
      {status.members !== null && <p className="text-sm">현재 구성원 {status.members}명</p>}
      {frozen ? <>
        <p>폐쇄 예정: {closureTime(status.dueAt)} (한국 시간)</p>
        <p className="text-sm">{status.expired ? '폐쇄 절차가 진행 중입니다. 더 이상 취소하거나 공동체 기록을 열람할 수 없습니다.' : '기록은 읽기 전용이며 새 가입·작성·설정 변경·보상 지급·공동체 알림이 중단됩니다.'}</p>
        {!status.expired && status.state === 'scheduled' && <Button variant="outline" disabled={pending} onClick={() => run('cancel')}>폐쇄 예약 취소</Button>}
        {operator && status.state === 'failed' && <div className="space-y-2"><p>삭제 작업이 지연되었습니다. 시도 {status.attempts || 0}회</p><p className="break-all text-sm">문의 번호: {status.reference}</p><Button disabled={pending} onClick={() => run('retry')}>삭제 작업 재시도 요청</Button></div>}
      </> : <>
        <p className="text-sm leading-relaxed">예약 후 7일(168시간) 동안 기록을 확인할 수 있고, 예정 시각 전까지 취소할 수 있습니다. 그 후 셀·소속·체크리스트와 메모·다짐·달란트·일천번제·공동체 설정이 영구 삭제됩니다. 복원 기능은 없습니다.</p>
        <p className="text-sm">회원 로그인 계정·프로필·다른 공동체 기록·공용 운영자 공지는 유지됩니다.</p>
        {!status.ready ? <p role="status">자동 삭제 작업이 준비되지 않아 아직 예약할 수 없습니다.</p> : <form onSubmit={e => { e.preventDefault(); run('schedule') }} className="space-y-3">
          <label className="block space-y-2"><span className="text-sm">확인을 위해 공동체 이름을 입력하세요</span><Input value={name} onChange={e => setName(e.target.value)} disabled={pending} autoComplete="off" /></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={pending} /><span>7일 후 공동체 기록이 영구 삭제되며 복구할 수 없음을 확인했습니다.</span></label>
          <Button type="submit" variant="destructive" disabled={pending || !confirmed || name.trim() !== status.name?.trim()}>{pending ? '처리 중…' : '폐쇄 예약하기'}</Button>
        </form>}
      </>}
    </>}
    {frozen && !operator && <Button variant="outline" disabled={pending} onClick={() => run('leave')}>이 공동체에서 탈퇴</Button>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>
}
