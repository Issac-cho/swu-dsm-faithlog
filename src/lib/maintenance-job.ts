import { createHash, timingSafeEqual } from 'node:crypto'
import { createClient } from '@/utils/supabase/server'
import { maintenanceAccess } from './maintenance-server'
import { maintenanceConfig, maintenanceHeaders } from './maintenance'

export async function maintenanceJobResponse(request: Request) {
  const expected = `Bearer ${process.env.CRON_SECRET || ''}`
  const supplied = request.headers.get('authorization') || ''
  if (!process.env.CRON_SECRET || !timingSafeEqual(createHash('sha256').update(supplied).digest(), createHash('sha256').update(expected).digest())) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: maintenanceHeaders })
  }
  if (maintenanceConfig().mode !== 'off') return Response.json({ skipped: true, reason: 'maintenance' }, { headers: maintenanceHeaders })
  try {
    if ((await maintenanceAccess(await createClient({ authOnly: true }))).allowed) return null
  } catch { /* Fail closed before enqueue, claim, dispatch or diagnostics. */ }
  return Response.json({ skipped: true, reason: 'maintenance' }, { headers: maintenanceHeaders })
}
