'use client'

import { clientDeploymentId, safeDeploymentId, type BrowserDiagnostics, type RequestObservation } from './error-telemetry'

type Recent = { observation: RequestObservation; endedAt: number }
let pageId = '', pagePath = '', errorIndex = 0, installed = false
const recent: Recent[] = []
const failures = new WeakMap<object, RequestObservation>()
export const unknownRequest = (): RequestObservation => ({ kind: 'unknown', measurement: 'unknown', durationMs: null, httpStatus: null, serverDeploymentId: 'unknown' })
export const elapsed = (started: number) => {
  const value = Math.round(Date.now() - started)
  return value >= 0 && value <= 120000 ? value : null
}
export function newDiagnosticPage(path: string) {
  pageId = crypto.randomUUID(); pagePath = path; errorIndex = 0
}
export function diagnosticPage() {
  const path = typeof location === 'undefined' ? '/' : location.pathname
  if (!pageId || pagePath !== path) newDiagnosticPage(path)
  return { pageId, path: pagePath }
}
export function observeRequest(observation: RequestObservation, error?: unknown) {
  recent.push({ observation, endedAt: Date.now() })
  if (recent.length > 10) recent.shift()
  if (error && typeof error === 'object') failures.set(error, observation)
}
export function browserDiagnostics(error: unknown, request?: RequestObservation, countError = true): BrowserDiagnostics {
  const page = diagnosticPage()
  let displayMode: BrowserDiagnostics['displayMode'] = 'unknown'
  try { displayMode = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true ? 'standalone' : 'browser' } catch { /* Unsupported browser. */ }
  return {
    pageId: page.pageId, errorIndex: countError ? (errorIndex = Math.min(1000, errorIndex + 1)) : errorIndex,
    online: typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : null,
    visibility: typeof document !== 'undefined' && ['visible', 'hidden'].includes(document.visibilityState) ? document.visibilityState as 'visible' | 'hidden' : 'unknown',
    displayMode, clientDeploymentId: clientDeploymentId(),
    request: (error && typeof error === 'object' ? failures.get(error) : undefined) || request || unknownRequest(),
    recentRequests: recent.filter(item => Date.now() - item.endedAt <= 10000).slice(-5).map(item => ({ ...item.observation, ageMs: Math.min(10000, Math.max(0, Date.now() - item.endedAt)) })),
  }
}

function sameOriginURL(input: string) {
  const url = new URL(input, location.href)
  if (url.origin !== location.origin || !/^\/(app(?:\/|$)|api\/|_next\/|login$|signup$)/.test(url.pathname)
    || /^\/api\/(errors(?:\/|$)|analytics$)/.test(url.pathname)) return null
  return url
}

// Observe existing same-origin requests; never read bodies, log URLs or retry requests.
export function installBrowserDiagnostics() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const original = window.fetch.bind(window)
  window.fetch = (input, init) => {
    let kind: RequestObservation['kind'] | undefined
    const started = Date.now()
    try {
      const url = sameOriginURL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url) {
        const headers = init?.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
        // Inspect names only; never copy or read Authorization/cookie/action values.
        const has = (name: string) => headers instanceof Headers ? headers.has(name) : Array.isArray(headers)
          ? headers.some(([key]) => key.toLowerCase() === name.toLowerCase()) : !!headers && Object.keys(headers).some(key => key.toLowerCase() === name.toLowerCase())
        kind = has('Next-Action') ? 'server_action' : url.searchParams.has('_rsc') || has('RSC') ? 'route_data'
          : url.pathname.startsWith('/_next/static/') ? 'asset' : url.pathname.startsWith('/api/') ? 'api' : 'fetch'
      }
    } catch { /* Invalid/unsupported input is still passed unchanged to fetch. */ }
    if (!kind) return original(input, init)
    function finish(response?: Response, error?: unknown) {
      try {
        if (kind) observeRequest({ kind, measurement: 'fetch_headers', durationMs: elapsed(started),
          httpStatus: response && response.status >= 100 && response.status <= 599 ? response.status : null,
          serverDeploymentId: safeDeploymentId(response?.headers.get('x-nextjs-deployment-id')) }, error)
      } catch { /* Diagnostics cannot change the original response. */ }
    }
    try {
      return original(input, init).then(response => { finish(response); return response }, error => { finish(undefined, error); throw error })
    } catch (error) { finish(undefined, error); throw error }
  }
  try {
    const observer = new PerformanceObserver(list => {
      try {
        for (const item of list.getEntries()) {
          const entry = item as PerformanceResourceTiming & { responseStatus?: number }
          if (!['script', 'link', 'css'].includes(entry.initiatorType) || !sameOriginURL(entry.name)?.pathname.startsWith('/_next/static/')) continue
          observeRequest({ kind: 'asset', measurement: 'resource', durationMs: entry.duration >= 0 && entry.duration <= 120000 ? Math.round(entry.duration) : null,
            httpStatus: entry.responseStatus && entry.responseStatus >= 100 && entry.responseStatus <= 599 ? entry.responseStatus : null, serverDeploymentId: 'unknown' })
        }
      } catch { /* Browser timing support differs. */ }
    })
    observer.observe({ type: 'resource', buffered: true })
  } catch { /* Resource timing is optional; fetch observations still work. */ }
}
