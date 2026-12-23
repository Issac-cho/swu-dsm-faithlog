import 'server-only'
import type { ErrorRecord } from './error-record'
import { maintenanceConfig } from './maintenance'

// This path must never call the application logger: DB failure must not recursively report itself.
export async function errorStoreRpc(name: 'record_app_error' | 'prune_app_errors' | 'mark_error_job_recovered' | 'record_browser_error' | 'record_error_recovery', args: object) {
  if (maintenanceConfig().mode !== 'off') return { ok: false, reason: 'maintenance' }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { ok: false, reason: 'not_configured' }
  try {
    const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args), cache: 'no-store', signal: AbortSignal.timeout(2500),
    })
    if (!response.ok) return { ok: false, reason: 'write_failed', status: response.status }
    return { ok: true, value: await response.json() as boolean | number | string }
  } catch { return { ok: false, reason: 'unavailable' } }
}

export async function persistErrorRecord(record: ErrorRecord, actor: string | null = null) {
  const result = await errorStoreRpc('record_app_error', { p_record: record, p_actor: actor })
  if (!result.ok) console.error(JSON.stringify({ event: 'error_capture_failed', reference: record.reference, reason: result.reason, status: result.status }))
  return result.ok && result.value === true
}
