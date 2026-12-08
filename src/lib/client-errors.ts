'use client'

import { safeErrorRoute, validClientError, validReference, type ClientErrorReport } from './error-record'

const storageKey = 'faithlog-error-reports-v1'
let queue: ClientErrorReport[] = []
let loaded = false
let sending = false
let inFlight: ClientErrorReport[] = []
let timer: ReturnType<typeof setTimeout> | undefined
const seen = new Set<string>()
const references = new WeakMap<object, string>()

function saveQueue() {
  try { localStorage.setItem(storageKey, JSON.stringify([...inFlight, ...queue].slice(-20))) } catch { /* Storage can be disabled. */ }
}

function loadQueue() {
  if (loaded) return
  loaded = true
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (Array.isArray(stored)) queue = stored.filter(validClientError).slice(-20)
  } catch { /* Malformed or disabled storage must not break the app. */ }
}

export async function flushClientErrors() {
  loadQueue()
  if (sending || !queue.length || typeof navigator !== 'undefined' && navigator.onLine === false) return
  sending = true
  const pending = queue.splice(0, 5)
  inFlight = pending
  const failed: ClientErrorReport[] = []
  try {
    for (const report of pending) {
      if (!validClientError(report)) continue
      try {
        const response = await fetch('/api/errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report), keepalive: true, signal: AbortSignal.timeout(4000) })
        // Keep transient failures and signed-out reports for the next online/load event.
        if (!response.ok && ![400, 403, 413].includes(response.status)) failed.push(report)
      } catch { failed.push(report) }
    }
  } finally {
    queue = [...failed, ...queue].slice(-20)
    inFlight = []
    saveQueue()
    sending = false
    if (!failed.length && queue.length && !timer) timer = setTimeout(() => { timer = undefined; void flushClientErrors() }, 1000)
  }
}

export function reportClientError(operation: ClientErrorReport['operation'], error: unknown, fallbackReference?: string): string {
  let reference = validReference(fallbackReference) ? fallbackReference : '수집 불가'
  try {
    const info = typeof error === 'object' && error !== null ? error as { digest?: unknown; name?: unknown } : {}
    const digest = typeof info.digest === 'string' && (validReference(info.digest) || /^\d{1,20}$/.test(info.digest)) ? info.digest : undefined
    reference = validReference(digest) ? digest : validReference(fallbackReference) ? fallbackReference : typeof error === 'object' && error !== null && references.get(error)
      || `FL-${operation === 'browser.action' ? 'temporary' : 'unexpected'}-${crypto.randomUUID()}`
    if (typeof error === 'object' && error !== null) references.set(error, reference)
    if (typeof location === 'undefined') return reference
    loadQueue()
    const route = safeErrorRoute(location.pathname)
    // A render boundary and the global listener can observe the same server error.
    const key = digest ? `${digest}:${route}` : reference
    if (seen.has(key) || queue.length >= 20) return reference
    if (seen.size >= 100) seen.clear()
    seen.add(key)
    const name = ['TypeError', 'ReferenceError', 'SyntaxError', 'ChunkLoadError', 'Error'].includes(String(info.name)) ? String(info.name) : undefined
    queue.push({ reference, digest, timestamp: new Date().toISOString(), operation, route, code: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : name })
    saveQueue()
    if (!timer) timer = setTimeout(() => { timer = undefined; void flushClientErrors() }, 1000)
  } catch { /* Monitoring must never break the original error handling. */ }
  return reference
}
