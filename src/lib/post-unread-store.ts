import { isPostUnreadStatus } from './post-unread'

export type PostUnreadSnapshot = { userId: string | null; count: number | null; unreadIds: readonly string[]; error: boolean }

// One session-scoped store owns polling and acknowledgements for every badge/list on the page.
export function createPostUnreadStore(initialUserId: string, request: typeof fetch = fetch) {
  let snapshot: PostUnreadSnapshot = { userId: initialUserId, count: null, unreadIds: [], error: false }
  let generation = 0, disposed = false, lastAttempt = -Infinity
  let reading: Promise<void> | null = null
  let controller: AbortController | null = null
  const listeners = new Set<() => void>()
  const marks = new Map<string, Promise<boolean>>()
  const emit = (next: PostUnreadSnapshot) => { snapshot = next; listeners.forEach(listener => listener()) }
  const online = () => typeof navigator === 'undefined' || navigator.onLine !== false

  function setUser(userId: string | null) {
    if (userId === snapshot.userId) return
    generation++; controller?.abort(); reading = null; marks.clear(); lastAttempt = -Infinity
    emit({ userId, count: null, unreadIds: [], error: false })
  }

  async function accept(response: Response, version: number, userId: string) {
    if (disposed || version !== generation || userId !== snapshot.userId) return
    if (response.status === 401) { setUser(null); return }
    if (!response.ok) throw new Error('read_status_failed')
    const value: unknown = await response.json()
    if (disposed || version !== generation || userId !== snapshot.userId) return
    if (!isPostUnreadStatus(value)) throw new Error('invalid_read_status')
    if (value.userId !== userId) { setUser(null); return }
    emit({ ...value, error: false })
  }

  function refresh(force = false): Promise<void> {
    if (disposed || !snapshot.userId || !online()) return Promise.resolve()
    if (reading) return reading
    if (marks.size) return Promise.resolve()
    // Focus, visibility and route events often arrive together. Failed background reads back off for a minute.
    if (!force && Date.now() - lastAttempt < (snapshot.error ? 60000 : 1000)) return Promise.resolve()
    const userId = snapshot.userId, version = generation
    lastAttempt = Date.now()
    controller = new AbortController()
    const current = controller
    const work = (async () => {
      let timedOut = false
      const timeout = setTimeout(() => { timedOut = true; current.abort() }, 8000)
      try {
        const response = await request('/api/operator-posts/unread', { cache: 'no-store', signal: current.signal })
        await accept(response, version, userId)
      } catch {
        if ((!current.signal.aborted || timedOut) && !disposed && version === generation) emit({ ...snapshot, error: true })
      } finally { clearTimeout(timeout) }
    })()
    reading = work
    void work.finally(() => { if (reading === work) reading = null })
    return work
  }

  function markRead(postId: string): Promise<boolean> {
    const existing = marks.get(postId)
    if (existing) return existing
    if (disposed || !snapshot.userId || !online()) return Promise.resolve(false)
    const userId = snapshot.userId
    generation++; controller?.abort(); reading = null
    const version = generation
    const work = (async () => {
      const current = new AbortController()
      const timeout = setTimeout(() => current.abort(), 8000)
      try {
        const response = await request('/api/operator-posts/unread', { method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postId }), signal: current.signal })
        if (disposed || userId !== snapshot.userId) return false
        await accept(response, version, userId)
        return response.ok && userId === snapshot.userId
      } catch {
        if (!disposed && userId === snapshot.userId && version === generation) emit({ ...snapshot, error: true })
        return false
      } finally { clearTimeout(timeout) }
    })()
    marks.set(postId, work)
    void work.finally(() => {
      if (marks.get(postId) !== work) return
      marks.delete(postId)
      // Concurrent read responses can arrive out of order; reconcile after every outstanding write finishes.
      if (!marks.size && userId === snapshot.userId) void refresh(true)
    })
    return work
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh, markRead, setUser,
    start() { disposed = false },
    stop() { disposed = true; generation++; controller?.abort(); reading = null; marks.clear(); lastAttempt = -Infinity },
  }
}
export type PostUnreadStore = ReturnType<typeof createPostUnreadStore>
