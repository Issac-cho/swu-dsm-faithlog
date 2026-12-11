import { maintenanceJobResponse } from '@/lib/maintenance-job'
import { errorAlertCronAuthorized, runErrorAlerts } from '@/lib/error-alerts-server'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const maintenance = await maintenanceJobResponse(request)
  if (maintenance) return maintenance
  if (!errorAlertCronAuthorized(request)) return new Response(null, { status: 401 })
  const result = await runErrorAlerts()
  return Response.json(result, { status: result.failed ? 503 : 200 })
}
