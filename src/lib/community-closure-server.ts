import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkServerRead } from './server-errors'
import type { ClosureStatus } from './community-closure'

export function closureEnabled() { return process.env.COMMUNITY_CLOSURE_ENABLED === 'true' }

export async function closureStatus(db: SupabaseClient, community: string): Promise<ClosureStatus | null> {
  if (!closureEnabled()) return null
  const { data, error } = await db.rpc('community_closure_status', { p_community: community })
  checkServerRead('community.closure.status', error)
  if (!data || !['active', 'scheduled', 'cancelled', 'deleting', 'failed', 'deleted'].includes(data.state) || typeof data.expired !== 'boolean') {
    checkServerRead('community.closure.status', { code: 'INVALID_CONFIGURATION' })
  }
  return data as ClosureStatus
}

export async function closureAdmission(db: SupabaseClient): Promise<{ membershipId: string | null; blocked: boolean } | null> {
  if (!closureEnabled()) return null
  const { data, error } = await db.rpc('community_closure_admission')
  checkServerRead('community.closure.admission', error)
  if (!data || typeof data.blocked !== 'boolean' || !(data.membershipId === null || typeof data.membershipId === 'string')) {
    checkServerRead('community.closure.admission', { code: 'INVALID_CONFIGURATION' })
  }
  return data
}
