const key = 'faithlog-brand-notice-v1'
const event = 'faithlog-brand-notice-change'
let dismissedInMemory = false

export function brandNoticeSnapshot() {
  if (dismissedInMemory) return false
  try { return window.localStorage.getItem(key) !== 'read' } catch { return true }
}

export function serverBrandNoticeSnapshot() { return false }

export function subscribeBrandNotice(listener: () => void) {
  window.addEventListener('storage', listener)
  window.addEventListener(event, listener)
  return () => {
    window.removeEventListener('storage', listener)
    window.removeEventListener(event, listener)
  }
}

export function dismissBrandNotice() {
  dismissedInMemory = true
  try { window.localStorage.setItem(key, 'read') } catch { /* Keep the app usable when storage is unavailable. */ }
  window.dispatchEvent(new Event(event))
}
