import { createClient } from '@/utils/supabase/server'
import { closureAdmission, closureStatus, closureEnabled } from '@/lib/community-closure-server'
import { closureFingerprint } from '@/lib/community-closure'
import { checkServerRead } from '@/lib/server-errors'
import { actionFailure } from '@/lib/action-errors'
import { readAuthUser } from '@/lib/auth-server'

const headers = { 'Cache-Control': 'no-store, max-age=0', Vary: 'Cookie' }
export async function GET() {
  if (!closureEnabled()) return Response.json({ unavailable: true }, { status: 503, headers })
  try {
    const db = await createClient()
    const user = await readAuthUser(db)
    if (!user) return new Response(null, { status: 401, headers })
    const admission = await closureAdmission(db)
    if (!admission?.membershipId) return Response.json({ fingerprint: closureFingerprint(null, !!admission?.blocked, null) }, { headers })
    const { data: membership, error } = await db.from('community_memberships').select('community_id').eq('id', admission.membershipId).eq('user_id', user.id).maybeSingle()
    checkServerRead('community.closure.poll.membership', error)
    const community = membership?.community_id || null
    const status = community ? await closureStatus(db, community) : null
    return Response.json({ fingerprint: closureFingerprint(status, false, community) }, { headers })
  } catch (error) { return Response.json(actionFailure('community.closure.poll', error), { status: 503, headers }) }
}
