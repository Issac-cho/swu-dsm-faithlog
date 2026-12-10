'use client'

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'
import { createPostUnreadStore, type PostUnreadStore } from '@/lib/post-unread-store'

const Context = createContext<PostUnreadStore | null>(null)

export default function PostUnreadProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [store] = useState(() => createPostUnreadStore(userId))
  const pathname = usePathname()
  useEffect(() => {
    store.start()
    const visibleRefresh = () => { if (document.visibilityState === 'visible') void store.refresh() }
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      store.setUser(session?.user.id || null)
      // Supabase auth callbacks must not await another auth operation.
      queueMicrotask(visibleRefresh)
    })
    window.addEventListener('focus', visibleRefresh)
    window.addEventListener('online', visibleRefresh)
    document.addEventListener('visibilitychange', visibleRefresh)
    const timer = window.setInterval(visibleRefresh, 60000)
    visibleRefresh()
    return () => {
      subscription.unsubscribe(); clearInterval(timer); store.stop()
      window.removeEventListener('focus', visibleRefresh)
      window.removeEventListener('online', visibleRefresh)
      document.removeEventListener('visibilitychange', visibleRefresh)
    }
  }, [store])
  useEffect(() => { if (document.visibilityState === 'visible') void store.refresh() }, [pathname, store])
  return <Context.Provider value={store}>{children}</Context.Provider>
}

export function usePostUnread() {
  const store = useContext(Context)
  if (!store) throw new Error('PostUnreadProvider is required')
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return { ...snapshot, refresh: store.refresh, markRead: store.markRead }
}
