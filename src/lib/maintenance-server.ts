import type { SupabaseClient } from '@supabase/supabase-js'
import { maintenanceConfig, maintenanceError } from './maintenance'

// No application client factory here: it uses this guard itself.
export async function maintenanceAccess(client: SupabaseClient, login = false) {
  const { mode } = maintenanceConfig()
  if (mode === 'locked') return { allowed: false, operator: null }
  try {
    const { data, error } = await client.rpc('maintenance_access').abortSignal(AbortSignal.timeout(4000))
    // Staged installation only: an absent migration is compatible with off, never verify.
    if (error) return { allowed: mode === 'off' && ['PGRST202', '42883'].includes(error.code), operator: null }
    if (!data || data.mode !== mode) return { allowed: false, operator: null }
    if (mode === 'off' || login) return { allowed: true, operator: null }
    const { data: auth, error: authError } = await client.auth.getUser()
    const user = !authError && auth.user && data.user_id === auth.user.id ? auth.user : null
    const operator = user && data.operator === true ? user.id : null
    const verifier = user && (data.operator === true || data.verifier === true) ? user.id : null
    return { allowed: !!verifier, operator, verifier }
  } catch { return { allowed: false, operator: null } }
}

export async function assertMaintenanceAccess(client: SupabaseClient, login = false) {
  const access = await maintenanceAccess(client, login)
  if (!access.allowed) throw maintenanceError()
  return access
}
