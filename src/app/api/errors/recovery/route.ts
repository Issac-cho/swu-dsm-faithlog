import { createClient } from '@/utils/supabase/server'
import { validClientRecovery } from '@/lib/error-record'
import { errorStoreRpc } from '@/lib/error-store'

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 })
  try {
    const raw = await request.text()
    if (raw.length > 6000) return new Response(null, { status: 413 })
    let report: unknown
    try { report = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
    if (!validClientRecovery(report)) return new Response(null, { status: 400 })
    const db = await createClient()
    const { data: { user }, error } = await db.auth.getUser()
    if (error || !user) return new Response(null, { status: error?.status && error.status >= 500 ? 503 : 401 })
    const saved = await errorStoreRpc('record_error_recovery', { p_reference: report.reference, p_event_id: report.eventId, p_actor: user.id,
      p_event: { timestamp: report.timestamp, pageId: report.pageId, attemptId: report.attemptId, method: report.method, outcome: report.outcome, diagnostics: report.diagnostics } })
    return new Response(null, { status: !saved.ok ? 503 : saved.value === 'stored' ? 204 : saved.value === 'missing' ? 409 : 429 })
  } catch { return new Response(null, { status: 503 }) }
}
