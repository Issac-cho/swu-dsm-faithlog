const version = 'intercession-notice-v1'
const changeEvent = 'faithlog-admin-announcement-change'
const dismissed = new Set<string>()

export function canSeeModuleAnnouncement(role: string | null | undefined) {
  return role === 'admin' || role === 'sub_admin'
}

export function createModuleAnnouncementStore(userId: string, communityId: string) {
  const key = `faithlog-admin-announcement:${version}:${userId}:${communityId}`
  return {
    getSnapshot() {
      if (dismissed.has(key)) return false
      try { return window.localStorage.getItem(key) !== 'read' } catch { return true }
    },
    getServerSnapshot: () => false,
    subscribe(listener: () => void) {
      window.addEventListener('storage', listener)
      window.addEventListener(changeEvent, listener)
      return () => {
        window.removeEventListener('storage', listener)
        window.removeEventListener(changeEvent, listener)
      }
    },
    dismiss() {
      dismissed.add(key)
      try { window.localStorage.setItem(key, 'read') } catch { /* Memory fallback keeps dismissal usable. */ }
      window.dispatchEvent(new Event(changeEvent))
    },
  }
}
