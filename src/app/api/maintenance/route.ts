import { maintenanceConfig, maintenanceHeaders } from '@/lib/maintenance'

export const dynamic = 'force-dynamic'
export function GET() {
  return Response.json(maintenanceConfig(), { headers: maintenanceHeaders })
}
