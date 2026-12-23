import 'server-only'
import { after } from 'next/server'
import { ERROR_CATEGORIES, errorSeverity, safeErrorRoute, validReference, type ErrorCategory, type ErrorRecord, type ErrorSource, type ActionFailureContext } from './error-record'
import { persistErrorRecord } from './error-store'
import { serverDeploymentId } from './error-telemetry'

type FailureKind = 'temporary' | 'configuration' | 'unexpected'
type Diagnostic = { name?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; message?: unknown; details?: unknown; hint?: unknown; stack?: unknown; cause?: unknown; digest?: unknown }

function diagnostic(error: unknown): Diagnostic {
  return typeof error === 'object' && error !== null ? error : {}
}

const connectionCodes = ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'ABORT_ERR', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']

function connectionDiagnostics(error: unknown) {
  const codes = new Set<string>()
  const visited = new Set<object>()
  const root = diagnostic(error)
  const fetchFailure = typeof root.message === 'string' && /^(TypeError: )?(fetch failed|Failed to fetch|Network request failed)$/.test(root.message)
  function visit(value: unknown, depth: number) {
    if (depth > 3 || !value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)
    const item = value as Diagnostic & { errors?: unknown }
    if (connectionCodes.includes(String(item.code))) codes.add(String(item.code))
    if (fetchFailure) {
      // postgrest-js may flatten the fetch cause into details. Extract codes only.
      for (const text of [item.message, item.details]) if (typeof text === 'string') {
        for (const code of connectionCodes) if (new RegExp(`\\b${code}\\b`).test(text)) codes.add(code)
      }
    }
    visit(item.cause, depth + 1)
    if (Array.isArray(item.errors)) for (const child of item.errors.slice(0, 5)) visit(child, depth + 1)
  }
  visit(error, 0)
  return [...codes].slice(0, 8)
}

export function failureKind(error: unknown): FailureKind {
  const { code } = diagnostic(error)
  if (['42P01', '42703', '42883', '42501', 'PGRST202', 'PGRST204', 'INVALID_CONFIGURATION'].includes(String(code))) return 'configuration'
  if (/^(08|53|57)/.test(String(code)) || ['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '57014'].includes(String(code))) return 'temporary'
  if (/fetch failed|timeout|network|failed to fetch/i.test(String(diagnostic(error).message)) || connectionDiagnostics(error).length) return 'temporary'
  const status = diagnostic(error).status ?? diagnostic(error).statusCode
  if (typeof status === 'number' && (status >= 500 || status === 429)) return 'temporary'
  return 'unexpected'
}

// Free-form DB messages/details can contain prayer text, memo contents or credentials.
// Retain only known technical templates; unknown text never enters our structured log.
export function safeDiagnostic(value: unknown) {
  if (typeof value !== 'string') return undefined
  if (['JWT expired', 'JWT issued at future', 'JWT not yet valid'].includes(value)) return value
  const text = value.replace(/https?:\/\/\S+/g, '[url]').replace(/"[^"\n]*"|'[^'\n]*'|\([^\n]*\)/g, '[redacted]')
  if (/^(relation \[redacted\] does not exist|column \[redacted\] does not exist|function \[redacted\] does not exist|permission denied for (table|schema|function) \[redacted\]|canceling statement due to statement timeout|Could not find the (table|function) \[redacted\] in the schema cache|TypeError: fetch failed|fetch failed|Failed to fetch|Network request failed)$/i.test(text)) return text
  return '[omitted: free-form diagnostic]'
}

export function buildServerFailure(operation: string, error: unknown, reference?: string, route?: string, publicOutcome?: { code: string; message: string }, context?: ActionFailureContext) {
  const info = diagnostic(error)
  const preservedKind = reference?.match(/^FL-(temporary|configuration|unexpected)-/)?.[1] as FailureKind | undefined
  const kind = preservedKind || failureKind(error)
  const id = validReference(reference) ? reference : `FL-${kind}-${crypto.randomUUID()}`
  const code = typeof info.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(info.code) ? info.code : undefined
  const category = ERROR_CATEGORIES.includes(publicOutcome?.code as ErrorCategory) ? publicOutcome!.code as ErrorCategory : kind
  const errorName = ['AuthSessionMissingError', 'AuthApiError', 'AuthRetryableFetchError', 'AuthUnknownError', 'AuthInvalidTokenResponseError', 'AuthInvalidJwtError', 'Error', 'TypeError', 'AbortError', 'TimeoutError'].includes(String(info.name)) ? String(info.name) : undefined
  const source: ErrorSource = operation.startsWith('cron.') || operation.startsWith('operatorDigest.') ? 'job' : operation.startsWith('device.') || operation === 'request.route' ? 'api'
    : operation.startsWith('middleware.') || operation === 'request.proxy' ? 'middleware'
    : publicOutcome || operation === 'request.action' ? 'action' : 'server'
  const record: ErrorRecord = {
    version: 1, event: 'application_error', timestamp: new Date().toISOString(), reference: id,
    digest: reference && !validReference(reference) && /^\d{1,20}$/.test(reference) ? reference : undefined,
    source, category, severity: errorSeverity(category),
    operation, route: route ? safeErrorRoute(route) : undefined, code,
    serverDeploymentId: serverDeploymentId(),
    status: typeof info.status === 'number' ? info.status : typeof info.statusCode === 'number' ? info.statusCode : undefined,
    publicMessage: publicOutcome?.message,
    message: safeDiagnostic(info.message), details: safeDiagnostic(info.details), hint: safeDiagnostic(info.hint),
    cause: info.cause ? safeDiagnostic(diagnostic(info.cause).message) : undefined,
    connectionCodes: connectionDiagnostics(error),
    errorName,
    context: context ? {
      ...context,
      mutationAttempted: context.mutationOutcome !== 'not_started',
      errorSource: context.stage === 'auth.getUser' ? 'supabase.auth' : ['authorization', 'db.read', 'db.mutation'].includes(context.stage) ? 'supabase.db' : 'application',
      statusOrigin: errorName === 'AuthSessionMissingError' ? 'sdk' : errorName === 'AuthApiError' ? 'upstream' : 'unknown',
      requiresReauthentication: category === 'authentication',
      retryPolicy: category === 'authentication' ? 'reauthenticate' : context.mutationOutcome !== 'not_started' ? 'check_state' : 'manual',
    } : undefined,
    // Keep source locations, excluding the exception message and arbitrary stack text.
    stack: typeof info.stack === 'string' ? info.stack.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 12).map(line => line.replace(/https?:\/\/[^\s)]+/g, '[url]').slice(0, 500)) : undefined,
  }
  return record
}

export function logServerFailure(operation: string, error: unknown, reference?: string, route?: string, publicOutcome?: { code: string; message: string }, context?: ActionFailureContext) {
  const record = buildServerFailure(operation, error, reference, route, publicOutcome, context)
  console.error(JSON.stringify(record))
  try {
    after(() => persistErrorRecord(record).then(() => {}))
  } catch {
    console.error(JSON.stringify({ event: 'error_capture_failed', reference: record.reference, reason: 'schedule_unavailable' }))
  }
  return record.reference
}

export function failServerRead(operation: string, error: unknown): never {
  const digest = logServerFailure(operation, error)
  // Next.js preserves an explicit digest in the production error boundary payload.
  throw Object.assign(new Error('서버에서 정보를 처리하지 못했습니다.'), { digest })
}

export function checkServerRead(operation: string, error: unknown) {
  if (error) failServerRead(operation, error)
}
