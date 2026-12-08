import { flushClientErrors, reportClientError } from '@/lib/client-errors'

window.addEventListener('error', event => { if (event.error) reportClientError('browser.runtime', event.error) })
window.addEventListener('unhandledrejection', event => {
  const digest = event.reason?.digest
  if (typeof digest === 'string' && /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(digest)) return
  reportClientError('browser.unhandled_rejection', event.reason)
})
window.addEventListener('online', () => { void flushClientErrors() })
window.addEventListener('pagehide', () => { void flushClientErrors() })
void flushClientErrors()
