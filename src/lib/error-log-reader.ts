import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import { ERROR_CATEGORIES, ERROR_SOURCES, safeErrorRoute, validReference } from './error-record'
import { safeDeploymentId, validBrowserDiagnostics, validTelemetryId } from './error-telemetry'
import { safeDiagnostic } from './server-errors'
import { maintenanceConfig } from './maintenance'

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const token = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(v) ? v : undefined
const sources = (v: unknown) => Array.isArray(v) ? v.filter(s => ERROR_SOURCES.includes(s)).slice(0, ERROR_SOURCES.length) : []
const pick = (v: unknown, keys: string[]) => Object.fromEntries(keys.flatMap(key => {
  const value = object(v)[key]
  return typeof value === 'boolean' || typeof value === 'string' && token(value) ? [[key, value]] : []
}))

// Persisted diagnostics are already sanitized. Project again so future schema additions
// (especially actor identifiers or free-form data) cannot silently expand this API.
export function projectLogRecord(value: unknown, detail = false) {
  const r = object(value)
  const result: Record<string, unknown> = pick(r, ['category', 'severity', 'operation', 'source', 'code', 'action', 'failureType', 'errorName', 'digest'])
  if (typeof r.route === 'string') result.route = safeErrorRoute(r.route)
  if (typeof r.status === 'number' && Number.isInteger(r.status) && r.status >= 100 && r.status <= 599) result.status = r.status
  if (detail) {
    for (const key of ['message', 'details', 'hint', 'cause']) if (typeof r[key] === 'string') result[key] = safeDiagnostic(r[key])
    for (const key of ['serverDeploymentId', 'collectorDeploymentId']) if (r[key]) result[key] = safeDeploymentId(r[key])
    result.context = pick(r.context, ['intent', 'stage', 'mutationOutcome', 'hasSessionCookie', 'mutationAttempted', 'errorSource', 'statusOrigin', 'requiresReauthentication', 'retryPolicy'])
    result.connectionCodes = Array.isArray(r.connectionCodes) ? r.connectionCodes.filter(v => typeof v === 'string' && /^[A-Z_]{2,50}$/.test(v)).slice(0, 8) : []
    result.stack = Array.isArray(r.stack) ? r.stack.filter((v): v is string => typeof v === 'string' && /^\s+at /.test(v)).slice(0, 12).map(v => v.replace(/https?:\/\/[^\s)]+/g, '[url]').slice(0, 500)) : []
  }
  return result
}

function storedBrowserDiagnostics(value: unknown) {
  // Only the collector may add this field. Keep the client DTO validator strict.
  const { collectorDeploymentId, ...diagnostics } = object(value)
  if (!validBrowserDiagnostics(diagnostics)) return null
  return { ...diagnostics, ...(collectorDeploymentId !== undefined ? { collectorDeploymentId: safeDeploymentId(collectorDeploymentId) } : {}) }
}

export function projectObservation(value: unknown) {
  const row = object(value), data = object(row.data)
  let diagnostic: unknown = null
  if (row.kind === 'error') {
    diagnostic = storedBrowserDiagnostics(data)
  } else if (row.kind === 'recovery' && validTelemetryId(data.pageId) && validTelemetryId(data.attemptId)
    && ['retry', 'reload', 'action_retry'].includes(String(data.method))
    && ['started', 'error_again', 'page_rendered', 'action_succeeded', 'action_rejected', 'redirected', 'left_page'].includes(String(data.outcome))) {
    const recoveryDiagnostics = storedBrowserDiagnostics(data.diagnostics)
    diagnostic = { ...pick(data, ['method', 'outcome', 'pageId', 'attemptId']),
      ...(recoveryDiagnostics ? { diagnostics: recoveryDiagnostics } : {}) }
  }
  return { kind: row.kind === 'recovery' ? 'recovery' : 'error', observedAt: row.observed_at, receivedAt: row.received_at, data: diagnostic, diagnosticUnavailable: diagnostic === null }
}

// Only this function has DB credentials; callers cannot specify tables, SQL or projections.
async function readTable(table: 'app_errors' | 'app_error_observations', params: URLSearchParams) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('not_configured')
  const response = await fetch(`${url}/rest/v1/${table}?${params}`, {
    method: 'GET', headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact' },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('query_failed')
  const rows: unknown = await response.json()
  const rawTotal = response.headers.get('content-range')?.split('/')[1]
  if (!Array.isArray(rows) || !rawTotal || !/^\d+$/.test(rawTotal)) throw new Error('invalid_response')
  return { rows: rows as Record<string, unknown>[], total: Number(rawTotal) }
}

export async function handleErrorLogRead(request: Request) {
  const secret = process.env.ERROR_LOG_READ_TOKEN
  if (!secret || !/^[A-Za-z0-9_-]{43,128}$/.test(secret)) return json({ error: 'reader_not_configured' }, 503)
  const authorization = request.headers.get('authorization') || ''
  if (!timingSafeEqual(createHash('sha256').update(authorization).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) return json({ error: 'unauthorized' }, 401)
  if (maintenanceConfig().mode !== 'off') return json({ error: 'maintenance' }, 503)
  const q = new URL(request.url).searchParams
  if ([...q.keys()].some(k => !['from', 'to', 'page', 'severity', 'category', 'operation', 'reference'].includes(k) || q.getAll(k).length !== 1)) return json({ error: 'invalid_query' }, 400)
  const reference = q.get('reference')
  if (reference !== null && (!validReference(reference) || q.size !== 1)) return json({ error: 'invalid_reference' }, 400)
  try {
    if (reference) {
      const errors = await readTable('app_errors', new URLSearchParams({ select: 'reference,occurred_at,received_at,sources,record', reference: `eq.${reference}`, limit: '1' }))
      if (!errors.rows.length) return json({ error: 'not_found' }, 404)
      const observations = await readTable('app_error_observations', new URLSearchParams({ select: 'kind,observed_at,received_at,data', reference: `eq.${reference}`, order: 'observed_at.desc,event_id.desc', limit: '100' }))
      const row = errors.rows[0]
      return json({ version: 1, mode: 'detail', reference, occurredAt: row.occurred_at, receivedAt: row.received_at, sources: sources(row.sources),
        record: projectLogRecord(row.record, true), observations: observations.rows.map(projectObservation), observationTotal: observations.total,
        observationsTruncated: observations.total > observations.rows.length })
    }
    // Explicit timestamps make all pages refer to the same window. End is exclusive.
    const from = q.get('from'), to = q.get('to'), page = q.get('page') || '0'
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
    if (!from || !to || !iso.test(from) || !iso.test(to) || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))
      || Date.parse(from) >= Date.parse(to) || Date.parse(to) - Date.parse(from) > 30 * 86400000
      || !/^\d{1,2}$/.test(page) || Number(page) > 19) return json({ error: 'invalid_window_or_page' }, 400)
    const params = new URLSearchParams({ select: 'reference,occurred_at,received_at,sources,record', order: 'occurred_at.desc,reference.asc', limit: '100', offset: String(Number(page) * 100) })
    params.set('and', `(occurred_at.gte.${new Date(from).toISOString()},occurred_at.lt.${new Date(to).toISOString()})`)
    for (const key of ['severity', 'category', 'operation'] as const) {
      const value = q.get(key)
      if (value === null) continue
      if (key === 'severity' ? !['warning', 'error'].includes(value) : key === 'category' ? !ERROR_CATEGORIES.includes(value as typeof ERROR_CATEGORIES[number]) : !/^[A-Za-z0-9_.]{1,160}$/.test(value)) return json({ error: 'invalid_filter' }, 400)
      params.set(`record->>${key}`, `eq.${value}`)
    }
    const data = await readTable('app_errors', params)
    const next = Number(page) * 100 + data.rows.length < data.total ? Number(page) + 1 : null
    return json({ version: 1, mode: 'list', from, to, total: data.total, page: Number(page),
      nextPage: next !== null && next < 20 ? next : null, truncated: next !== null && next >= 20,
      records: data.rows.map(row => ({ reference: row.reference, occurredAt: row.occurred_at, receivedAt: row.received_at, sources: sources(row.sources), ...projectLogRecord(row.record) })) })
  } catch {
    // Never echo upstream errors, credentials or recursively record reader failures.
    return json({ error: 'log_query_unavailable' }, 503)
  }
}
