'use client'

import { CLIENT_ACTION_NAMES, clientErrorCategory, safeErrorRoute, validClientError, validClientRecovery, validReference, type ClientErrorReport, type ClientRecoveryReport, type ClientActionName, type ClientFailureType } from './error-record'
import { browserDiagnostics, diagnosticPage } from './browser-diagnostics'
import type { RequestObservation } from './error-telemetry'

const storageKey = 'faithlog-error-reports-v1'
type PendingReport = ClientErrorReport | ClientRecoveryReport
let queue: PendingReport[] = []
let loaded = false
let sending = false
let inFlight: PendingReport[] = []
let timer: ReturnType<typeof setTimeout> | undefined
const seen = new Set<string>()
const references = new WeakMap<object, string>()
const contexts = new Map<string, { pageId: string; route: string }>()
const actionFailures = new Map<ClientActionName, string>()
type Recovery = { reference: string; pageId: string; route: string; attemptId: string; method: ClientRecoveryReport['method']; startedAt: number }
let recovery: Recovery | undefined
const recoveryKey = 'faithlog-error-recovery-v1'
function pendingRecovery() {
  if (!recovery) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(recoveryKey) || 'null')
      if (saved && typeof saved.startedAt === 'number' && validClientRecovery({ kind: 'recovery', eventId: saved.attemptId, reference: saved.reference, timestamp: new Date(saved.startedAt).toISOString(), pageId: saved.pageId, attemptId: saved.attemptId, method: saved.method, outcome: 'started' })
        && typeof saved.route === 'string' && saved.route === safeErrorRoute(saved.route)) recovery = saved
    } catch { /* Storage is optional. */ }
  }
  if (recovery && (Date.now() - recovery.startedAt > 300000 || recovery.startedAt > Date.now())) clearRecovery()
  return recovery
}
function clearRecovery() {
  recovery = undefined
  try { sessionStorage.removeItem(recoveryKey) } catch { /* Optional storage. */ }
}
function schedule() {
  saveQueue()
  if (!timer) timer = setTimeout(() => { timer = undefined; void flushClientErrors() }, 1000)
}
function recoveryEvent(item: Recovery, outcome: ClientRecoveryReport['outcome'], error?: unknown, request?: RequestObservation) {
  loadQueue()
  if (queue.length + inFlight.length >= 20) return
  queue.push({ kind: 'recovery', eventId: crypto.randomUUID(), reference: item.reference, timestamp: new Date().toISOString(), pageId: item.pageId, attemptId: item.attemptId, method: item.method, outcome,
    diagnostics: outcome === 'started' ? undefined : browserDiagnostics(error, request, false) })
  schedule()
}
export function beginErrorRecovery(reference: string, method: ClientRecoveryReport['method']) {
  try {
    const context = contexts.get(reference)
    if (!validReference(reference) || !context) return
    recovery = { reference, ...context, attemptId: crypto.randomUUID(), method, startedAt: Date.now() }
    try { sessionStorage.setItem(recoveryKey, JSON.stringify(recovery)) } catch { /* Memory still works. */ }
    recoveryEvent(recovery, 'started')
  } catch { /* Never block recovery. */ }
}
export function finishErrorRecovery(outcome: Exclude<ClientRecoveryReport['outcome'], 'started'>, error?: unknown, request?: RequestObservation) {
  try { const item = pendingRecovery(); if (item) { recoveryEvent(item, outcome, error, request); clearRecovery() } } catch { /* Best effort. */ }
}
export function pageRecoveryRendered() {
  try {
    const item = pendingRecovery()
    if (item && typeof location !== 'undefined' && item.route === location.pathname && item.method !== 'action_retry') finishErrorRecovery('page_rendered')
  } catch { /* Best effort. */ }
}
export function beginActionRecovery(action: ClientActionName) {
  try {
    const reference = actionFailures.get(action)
    if (reference && contexts.get(reference)?.pageId === diagnosticPage().pageId) beginErrorRecovery(reference, 'action_retry')
  } catch { /* Best effort. */ }
}
export function finishActionRecovery(action: ClientActionName, outcome: 'action_succeeded' | 'action_rejected' | 'redirected') {
  try { if (actionFailures.get(action) === pendingRecovery()?.reference) { finishErrorRecovery(outcome); actionFailures.delete(action) } } catch { /* Best effort. */ }
}
export function leaveRecoveryPage(path: string) {
  try { const item = pendingRecovery(); if (item && safeErrorRoute(path) !== item.route) finishErrorRecovery('left_page') } catch { /* Best effort. */ }
}

function saveQueue() {
  try { localStorage.setItem(storageKey, JSON.stringify([...inFlight, ...queue].slice(-20))) } catch { /* Storage can be disabled. */ }
}

function loadQueue() {
  if (loaded) return
  loaded = true
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (Array.isArray(stored)) queue = stored.filter(item => validClientError(item) || validClientRecovery(item)).slice(-20)
  } catch { /* Malformed or disabled storage must not break the app. */ }
}

export async function flushClientErrors() {
  loadQueue()
  if (sending || !queue.length || typeof navigator !== 'undefined' && navigator.onLine === false) return
  sending = true
  queue.sort((a, b) => Number('kind' in a) - Number('kind' in b))
  const pending = queue.splice(0, 5)
  inFlight = pending
  const failed: PendingReport[] = []
  try {
    for (const report of pending) {
      const isRecovery = 'kind' in report
      if (!(isRecovery ? validClientRecovery(report) : validClientError(report))) continue
      try {
        const response = await fetch(isRecovery ? '/api/errors/recovery' : '/api/errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report), keepalive: true, signal: AbortSignal.timeout(4000) })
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

export function clientFailureType(error: unknown): ClientFailureType {
  const info = typeof error === 'object' && error !== null ? error as { name?: unknown; message?: unknown; digest?: unknown } : {}
  const message = typeof info.message === 'string' ? info.message.slice(0, 1000) : ''
  if (validReference(info.digest) || typeof info.digest === 'string' && /^\d{1,20}$/.test(info.digest)) return 'server_error'
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline'
  if (/Failed to find Server Action|Server Action .* was not found|Unrecognized action ID/i.test(message)) return 'deployment_mismatch'
  if (info.name === 'ChunkLoadError' || /Loading chunk .* failed|Failed to fetch dynamically imported module/i.test(message)) return 'asset_load'
  if (/An unexpected response was received from the server/i.test(message)) return 'unexpected_response'
  if (info.name === 'TimeoutError') return 'timeout'
  if (info.name === 'AbortError') return 'aborted'
  if (/^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|Network request failed|fetch failed|Network connection lost\.?)$/i.test(message)) return 'network_error'
  return 'unknown'
}

export function reportClientError(operation: ClientErrorReport['operation'], error: unknown, fallbackReference?: string, action?: ClientActionName, request?: RequestObservation): string {
  let reference = validReference(fallbackReference) ? fallbackReference : '수집 불가'
  try {
    const info = typeof error === 'object' && error !== null ? error as { digest?: unknown; name?: unknown } : {}
    const digest = typeof info.digest === 'string' && (validReference(info.digest) || /^\d{1,20}$/.test(info.digest)) ? info.digest : undefined
    const failureType = clientFailureType(error)
    reference = validReference(digest) ? digest : validReference(fallbackReference) ? fallbackReference : typeof error === 'object' && error !== null && references.get(error)
      || `FL-${clientErrorCategory({ operation, failureType })}-${crypto.randomUUID()}`
    if (typeof error === 'object' && error !== null) references.set(error, reference)
    if (typeof location === 'undefined') return reference
    loadQueue()
    const route = safeErrorRoute(location.pathname)
    if (pendingRecovery()?.route === location.pathname) finishErrorRecovery('error_again', error, request)
    // A render boundary and the global listener can observe the same server error.
    const key = digest ? `${digest}:${route}` : reference
    if (seen.has(key) || queue.length + inFlight.length >= 20) return reference
    if (seen.size >= 100) seen.clear()
    seen.add(key)
    const diagnostics = browserDiagnostics(error, request)
    if (contexts.size >= 100) contexts.clear()
    contexts.set(reference, { pageId: diagnostics.pageId, route })
    if (action) actionFailures.set(action, reference)
    const name = ['TypeError', 'ReferenceError', 'SyntaxError', 'ChunkLoadError', 'Error'].includes(String(info.name)) ? String(info.name) : undefined
    queue.push({ reference, digest, timestamp: new Date().toISOString(), operation, route, code: failureType === 'offline' ? 'offline' : name,
      failureType, action: operation === 'browser.action' && CLIENT_ACTION_NAMES.includes(action as ClientActionName) ? action : undefined, reportId: crypto.randomUUID(), diagnostics })
    schedule()
  } catch { /* Monitoring must never break the original error handling. */ }
  return reference
}
