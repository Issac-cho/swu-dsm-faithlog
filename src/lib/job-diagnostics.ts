import 'server-only'
import { after } from 'next/server'
import { errorStoreRpc } from './error-store'

export const OBSERVED_JOBS = ['cron.enqueue_prayer_notifications', 'cron.enqueue_notification_items', 'cron.enqueue_checklist_alarms', 'cron.enqueue_operator_digest'] as const

// Success here means this RPC completed, not that a queued notification was delivered.
export async function observeJob<T extends { error?: unknown }>(operation: typeof OBSERVED_JOBS[number], run: () => PromiseLike<T>): Promise<T> {
  const startedAt = new Date().toISOString()
  const result = await run()
  if (!result.error) {
    try {
      after(async () => {
        const saved = await errorStoreRpc('mark_error_job_recovered', { p_operation: operation, p_started_at: startedAt })
        if (!saved.ok) console.error(JSON.stringify({ event: 'job_diagnostic_failed', operation, reason: saved.reason }))
      })
    } catch { console.error(JSON.stringify({ event: 'job_diagnostic_failed', operation, reason: 'schedule_unavailable' })) }
  }
  return result
}
