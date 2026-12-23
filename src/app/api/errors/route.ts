import { createClient } from '@/utils/supabase/server'
import { clientErrorCategory, networkFailureMessage, errorSeverity, safeErrorRoute, validClientError, type ErrorRecord } from '@/lib/error-record'
import { errorStoreRpc } from '@/lib/error-store'
import { serverDeploymentId } from '@/lib/error-telemetry'

export async function POST(request: Request) {
  // Never report failures of the error collector through itself.
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 })
  try {
    const raw = await request.text()
    if (raw.length > 6000) return new Response(null, { status: 413 })
    let report: unknown
    try { report = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
    if (!validClientError(report)) return new Response(null, { status: 400 })
    const db = await createClient()
    const { data: { user }, error } = await db.auth.getUser()
    if (error || !user) return new Response(null, { status: error && error.status && error.status >= 500 ? 503 : 401 })
    const category = clientErrorCategory(report)
    const record: ErrorRecord = {
      version: 1, event: 'application_error', source: 'browser', reference: report.reference,
      digest: report.digest, timestamp: report.timestamp, category, severity: errorSeverity(category),
      operation: report.operation, route: safeErrorRoute(report.route), code: report.code,
      action: report.action, failureType: report.failureType,
      collectorDeploymentId: serverDeploymentId(),
      publicMessage: report.operation === 'browser.action' ? '브라우저에서 작업 응답을 확인하지 못했습니다.' : networkFailureMessage(report.failureType) || '브라우저에서 화면 처리 오류가 보고되었습니다.',
    }
    const saved = report.diagnostics && report.reportId
      ? await errorStoreRpc('record_browser_error', { p_record: record, p_actor: user.id, p_event_id: report.reportId, p_diagnostic: { ...report.diagnostics, collectorDeploymentId: serverDeploymentId() } })
      : await errorStoreRpc('record_app_error', { p_record: record, p_actor: user.id })
    if (!saved.ok) console.error(JSON.stringify({ event: 'error_capture_failed', reference: report.reference, reason: saved.reason }))
    return new Response(null, { status: !saved.ok ? 503 : saved.value === true ? 204 : 429 })
  } catch { return new Response(null, { status: 503 }) }
}
