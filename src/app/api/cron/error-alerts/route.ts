import { errorAlertCronAuthorized, runErrorAlerts } from '@/lib/error-alerts-server'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  if (!errorAlertCronAuthorized(request)) return new Response(null, { status: 401 })
  const result = await runErrorAlerts()
  return Response.json(result, { status: result.failed ? 503 : 200 })
}
