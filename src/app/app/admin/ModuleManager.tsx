'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { callAction } from '@/lib/client-action'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MODULES, type ModuleId } from '@/lib/community-modules'
import { updateCommunityModules } from './module-actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

export default function ModuleManager({ communityId, enabled }: { communityId: string; enabled: ModuleId[] }) {
  const [selected, setSelected] = useState<ModuleId[]>(enabled)
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const markSaved = useUnsavedChanges(JSON.stringify([...selected].sort()))

  function toggle(id: ModuleId, checked: boolean) {
    setMessage('')
    setSelected(current => checked ? [...current, id] : current.filter(value => value !== id && (id !== 'checklist' || !['talent', 'prayer'].includes(value))))
  }

  return <Card>
    <CardHeader>
      <CardTitle>공동체 기능</CardTitle>
      <CardDescription>사용할 기능을 선택하세요. 기능을 꺼도 기록과 설정은 보관되며, 다시 켜면 이어서 사용할 수 있습니다.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <fieldset disabled={pending} className="grid gap-3 md:grid-cols-2">
        <legend className="sr-only">사용할 기능 선택</legend>
        {MODULES.map(module => <label key={module.id} className="flex items-start gap-3 rounded-md border p-3">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={selected.includes(module.id)}
            disabled={['talent', 'prayer'].includes(module.id) && !selected.includes('checklist')}
            onChange={event => toggle(module.id, event.target.checked)} />
          <span><span className="block font-medium">{module.name}</span><span className="text-sm text-muted-foreground">{module.description}</span></span>
        </label>)}
      </fieldset>
      <p className="text-sm text-muted-foreground">체크리스트를 끄면 달란트와 일천번제도 함께 꺼집니다. 셀·목양·주소록의 기록 링크와 달란트 표시는 관련 기능이 켜져 있을 때만 제공됩니다.</p>
      <Button disabled={pending} onClick={() => startTransition(async () => {
        try {
          const result = await callAction('updateCommunityModules', () => updateCommunityModules(communityId, selected))
          if (result.error) { setMessage(result.error); return }
          markSaved()
          setMessage('기능 설정을 저장했습니다.')
          router.refresh()
        } catch { setMessage('저장하지 못했습니다. 연결을 확인하고 다시 시도해주세요.') }
      })}>{pending ? '저장 중…' : '기능 설정 저장'}</Button>
      <p role="status" className="text-sm">{message}</p>
    </CardContent>
  </Card>
}
