import { maintenanceJobResponse } from '@/lib/maintenance-job'
import { observeJob } from '@/lib/job-diagnostics'
import { createHash, timingSafeEqual } from 'node:crypto'
import { notificationAdmin, pushConfigured, pushFailure, sendPush } from '@/lib/notifications-server'
import { actionFailure } from '@/lib/action-errors'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const maintenance = await maintenanceJobResponse(request)
  if (maintenance) return maintenance
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get('authorization') || ''
  if (!secret || !timingSafeEqual(createHash('sha256').update(auth).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) return new Response(null, { status: 401 })
  try {
    if (!pushConfigured()) return Response.json(actionFailure('operatorDigest.configuration', { code: 'INVALID_CONFIGURATION' }), { status: 503 })
    const db = notificationAdmin()
    const { error } = await observeJob('cron.enqueue_operator_digest', () => db.rpc('enqueue_operator_digest'))
    if (error) return Response.json(actionFailure('cron.enqueue_operator_digest', error), { status: 503 })
    const started = Date.now()
    let processed = 0
    let failed = false
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (Date.now() - started < 40000) {
        const { data: job, error: claimError } = await db.rpc('claim_operator_digest')
        if (claimError) { actionFailure('operatorDigest.claim', claimError); failed = true; break }
        if (!job) break
        let outcome = { result: 'accepted', code: '' }
        try {
          await sendPush({ endpoint: job.endpoint, keys: job.keys }, {
            title: '운영자 문의 알림', body: `안 읽은 문의가 ${job.unread}건 있습니다.`,
            url: '/app/operator/contact?tab=inquiries', tag: 'operator-inquiry-digest', expiresAt: job.expires_at,
          }, (Date.parse(job.expires_at) - Date.now()) / 1000)
        } catch (error) { actionFailure('operatorDigest.send', error); outcome = pushFailure(error) }
        const { error: finishError } = await db.rpc('finish_operator_digest', { p_id: job.id, p_token: job.token, p_result: outcome.result, p_code: outcome.code || null })
        if (finishError) { actionFailure('operatorDigest.finish', finishError); failed = true; break }
        if (outcome.result !== 'accepted' && outcome.result !== 'gone') failed = true
        processed++
      }
    }))
    return Response.json({ processed, failed }, { status: failed ? 503 : 200 })
  } catch (error) { return Response.json(actionFailure('operatorDigest.cron', error), { status: 503 }) }
}
