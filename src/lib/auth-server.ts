import 'server-only'
import type { createClient } from '@/utils/supabase/server'
import { failServerRead } from './server-errors'

export async function readAuthUser(supabase: Awaited<ReturnType<typeof createClient>>) {
  let result
  try {
    result = await supabase.auth.getUser()
  } catch (error) {
    failServerRead('auth.user.read', error)
  }
  const { data: { user }, error } = result
  // Missing/expired credentials are normal signed-out states, unlike auth service failures.
  if (error && !['AuthSessionMissingError'].includes(error.name) && !['session_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'bad_jwt', 'session_expired', 'user_not_found'].includes(error.code || '')) {
    failServerRead('auth.user.read', error)
  }
  return user
}
