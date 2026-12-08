'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { communityThemeCss, isThemeId, usesCommunityTheme, type ThemeId } from '@/lib/community-theme'

export default function CommunityTheme({ communityId, initialTheme }: {
  communityId: string | null; initialTheme: ThemeId
}) {
  const pathname = usePathname()
  const [fresh, setFresh] = useState<{
    path: string; communityId: string | null; initial: ThemeId; theme: ThemeId
  } | null>(null)
  const active = usesCommunityTheme(pathname)
  useEffect(() => {
    if (!active || !communityId) return
    const controller = new AbortController()
    // Persistent App Router layouts do not refetch on every navigation.
    void fetch('/api/community-theme', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const value = await response.json()
        if (!controller.signal.aborted && isThemeId(value.theme)) {
          setFresh({ path: pathname, communityId, initial: initialTheme,
            theme: value.communityId === communityId ? value.theme : 'pink' })
        }
      }).catch(() => {})
    return () => controller.abort()
  }, [pathname, active, communityId, initialTheme])
  const current = fresh?.path === pathname && fresh.communityId === communityId && fresh.initial === initialTheme
    ? fresh.theme : initialTheme
  // Root variables also cover portals mounted outside the community layout.
  return <style data-community-theme={active ? current : 'pink'}>
    {communityThemeCss(active ? current : 'pink')}
  </style>
}
