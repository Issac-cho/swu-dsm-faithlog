import 'server-only'

type FailureKind = 'temporary' | 'configuration' | 'unexpected'
type Diagnostic = { code?: unknown; status?: unknown; message?: unknown; details?: unknown; hint?: unknown; stack?: unknown; cause?: unknown; digest?: unknown }

function diagnostic(error: unknown): Diagnostic {
  return typeof error === 'object' && error !== null ? error : {}
}

export function failureKind(error: unknown): FailureKind {
  const { code } = diagnostic(error)
  if (['42P01', '42703', '42883', '42501', 'PGRST202', 'PGRST204', 'INVALID_CONFIGURATION'].includes(String(code))) return 'configuration'
  if (/^(08|53|57)/.test(String(code)) || ['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', '57014'].includes(String(code))) return 'temporary'
  if (/fetch failed|timeout|network|failed to fetch/i.test(String(diagnostic(error).message))) return 'temporary'
  if (typeof diagnostic(error).status === 'number' && Number(diagnostic(error).status) >= 500) return 'temporary'
  return 'unexpected'
}

// Free-form DB messages/details can contain prayer text, memo contents or credentials.
// Retain only known technical templates; unknown text never enters our structured log.
function safeDiagnostic(value: unknown) {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/https?:\/\/\S+/g, '[url]').replace(/"[^"\n]*"|'[^'\n]*'|\([^\n]*\)/g, '[redacted]')
  if (/^(relation \[redacted\] does not exist|column \[redacted\] does not exist|function \[redacted\] does not exist|permission denied for (table|schema|function) \[redacted\]|canceling statement due to statement timeout|Could not find the (table|function) \[redacted\] in the schema cache|TypeError: fetch failed|fetch failed|Failed to fetch|Network request failed)$/i.test(text)) return text
  return '[omitted: free-form diagnostic]'
}

export function logServerFailure(operation: string, error: unknown, reference?: string, route?: string, publicOutcome?: { code: string; message: string }) {
  const info = diagnostic(error)
  const preservedKind = reference?.match(/^FL-(temporary|configuration|unexpected)-/)?.[1] as FailureKind | undefined
  const kind = preservedKind || failureKind(error)
  const id = reference || `FL-${kind}-${crypto.randomUUID()}`
  const code = typeof info.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(info.code) ? info.code : undefined
  console.error(JSON.stringify({
    event: 'server_failure', timestamp: new Date().toISOString(), reference: id,
    operation, route, kind, code, status: typeof info.status === 'number' ? info.status : undefined,
    actionCode: publicOutcome?.code, publicMessage: publicOutcome?.message,
    message: safeDiagnostic(info.message), details: safeDiagnostic(info.details), hint: safeDiagnostic(info.hint),
    cause: info.cause ? safeDiagnostic(diagnostic(info.cause).message) : undefined,
    // Keep source locations, excluding the exception message and arbitrary stack text.
    stack: typeof info.stack === 'string' ? info.stack.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 12).map(line => line.replace(/https?:\/\/[^\s)]+/g, '[url]')) : undefined,
  }))
  return id
}

export function failServerRead(operation: string, error: unknown): never {
  const digest = logServerFailure(operation, error)
  // Next.js preserves an explicit digest in the production error boundary payload.
  throw Object.assign(new Error('서버에서 정보를 처리하지 못했습니다.'), { digest })
}

export function checkServerRead(operation: string, error: unknown) {
  if (error) failServerRead(operation, error)
}
