'use client'

import { useEffect, useState } from 'react'
import { isConfirmedReload } from '@/lib/page-recovery'

const dirtyForms = new Set<symbol>()
const message = '저장하지 않은 변경사항이 있습니다. 저장하지 않고 이동할까요?'

type NavigationEvent = Event & { destination: { sameDocument: boolean }; hashChange: boolean }
type NavigationTarget = EventTarget

// Chromium's Navigation API also covers browser back/forward. Older browsers use link/unload guards.
function navigationTarget() {
  return (window as Window & { navigation?: NavigationTarget }).navigation
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirtyForms.size || isConfirmedReload()) return
  event.preventDefault()
  event.returnValue = ''
}

function navigate(event: Event) {
  const navigation = event as NavigationEvent
  if (dirtyForms.size && navigation.destination.sameDocument && !navigation.hashChange && event.cancelable && !window.confirm(message)) event.preventDefault()
}

function click(event: MouseEvent) {
  if (navigationTarget() || !dirtyForms.size || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = (event.target as Element).closest('a[href]') as HTMLAnchorElement | null
  if (!link || link.target === '_blank' || link.hasAttribute('download') || link.href === window.location.href) return
  if (!window.confirm(message)) { event.preventDefault(); event.stopPropagation() }
}

export function useUnsavedChanges(signature: string) {
  const [saved, setSaved] = useState(signature)
  const dirty = signature !== saved
  useEffect(() => {
    if (!dirty) return
    const id = Symbol()
    dirtyForms.add(id)
    window.addEventListener('beforeunload', beforeUnload)
    navigationTarget()?.addEventListener('navigate', navigate)
    document.addEventListener('click', click, true)
    return () => {
      dirtyForms.delete(id)
      if (dirtyForms.size) return
      window.removeEventListener('beforeunload', beforeUnload)
      navigationTarget()?.removeEventListener('navigate', navigate)
      document.removeEventListener('click', click, true)
    }
  }, [dirty])
  return (nextSignature: string = signature) => setSaved(nextSignature)
}
