import { maintenanceJobResponse } from '@/lib/maintenance-job'
import { createHash, timingSafeEqual } from 'node:crypto'
import { errorStoreRpc } from '@/lib/error-store'

export async function GET(request: Request) {
  const maintenance = await maintenanceJobResponse(request)
  if (maintenance) return maintenance
  const secret = process.env.CRON_SECRET
  const auth = request.headers.get('authorization') || ''
  if (!secret || !timingSafeEqual(createHash('sha256').update(auth).digest(), createHash('sha256').update(`Bearer ${secret}`).digest())) return new Response(null, { status: 401 })
  const result = await errorStoreRpc('prune_app_errors', {})
  if (!result.ok) console.error(JSON.stringify({ event: 'error_retention_failed', reason: result.reason, status: result.status }))
  return Response.json(result.ok ? { removed: result.value } : { error: '오류 기록 정리에 실패했습니다.' }, { status: result.ok ? 200 : 503 })
}
