'use client'

import { useUnsavedChanges } from './useUnsavedChanges'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { callAction } from '@/lib/client-action'
import { PALETTES, THEME_IDS, THEME_NAMES, previewThemeCss, type ThemeId } from '@/lib/community-theme'
import { updateCommunityTheme } from './theme-actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export default function ThemeSettings({ communityId, communityName, initialTheme, failed }: {
  communityId: string; communityName: string; initialTheme: ThemeId; failed: boolean
}) {
  const [selected, setSelected] = useState(initialTheme)
  const [saved, setSaved] = useState(initialTheme)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const markSaved = useUnsavedChanges(selected)

  return <Card id="theme-settings">
    <style>{previewThemeCss()}</style>
    <CardHeader><CardTitle>테마 색상</CardTitle></CardHeader>
    <CardContent className="space-y-5">
      <p className="text-sm text-muted-foreground">{communityName} · 현재 테마: {failed ? '확인 필요' : THEME_NAMES[saved]}</p>
      {failed && <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>테마를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.</p>
        <Button variant="outline" onClick={() => router.refresh()}>다시 불러오기</Button>
      </div>}
      <form onSubmit={event => {
        event.preventDefault()
        if (failed || pending || selected === saved) return
        const requested = selected
        setError('')
        setMessage('')
        startTransition(async () => {
          const result = await callAction('updateCommunityTheme', () => updateCommunityTheme(communityId, requested))
          if (result.error) {
            setError(result.error)
            return
          }
          markSaved()
          setSaved(requested)
          setMessage('테마를 저장했습니다.')
          router.refresh()
        })
      }} className="space-y-5">
        <fieldset disabled={pending || failed} className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <legend className="sr-only">공동체 테마 선택</legend>
          {THEME_IDS.map(theme => <label key={theme} className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md border p-2 has-checked:ring-2 has-checked:ring-ring has-disabled:cursor-default has-disabled:opacity-60">
            <input type="radio" name="community-theme" value={theme} checked={selected === theme}
              className="h-4 w-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onChange={() => { setSelected(theme); setMessage(''); setError('') }} />
            <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full" style={{ backgroundColor: PALETTES[theme].primary }} />
            <span className="whitespace-nowrap text-sm">{THEME_NAMES[theme]}</span>
          </label>)}
        </fieldset>
        <details className="space-y-3">
          <summary className="min-h-11 cursor-pointer py-3 font-medium">미리보기 펼치기</summary>
        <section aria-label={THEME_NAMES[selected] + ' 테마 미리보기'} data-theme-preview={selected}
          className="space-y-4 rounded-lg border bg-background p-4 text-foreground">
          <h3 className="font-semibold">미리보기 · {THEME_NAMES[selected]}</h3>
          <div className="space-y-3 rounded-lg border bg-card p-4 text-card-foreground">
            <p className="font-medium">오늘의 체크리스트</p>
            <label className="block text-sm">메모
              <Input readOnly value="" aria-label="테마 미리보기 메모" className="mt-1" />
            </label>
            <div role="progressbar" aria-label="미리보기 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={60}
              className="h-3 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-3/5 bg-primary" />
            </div>
            <Button type="button">체크리스트 작성하기</Button>
          </div>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">기록 달성률</p>
            <div className="flex flex-wrap gap-1" aria-label="달성률 0%부터 100%까지">
              {Array.from({ length: 11 }, (_, level) => <span key={level} title={level * 10 + '%'}
                className="h-5 w-5 rounded-sm border border-border" style={{ backgroundColor: 'var(--heatmap-' + level + ')' }} />)}
            </div>
          </div>
        </section>
        </details>
        <Button type="submit" disabled={pending || failed || selected === saved}>{pending ? '저장 중…' : '테마 저장'}</Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
      </form>
    </CardContent>
  </Card>
}
