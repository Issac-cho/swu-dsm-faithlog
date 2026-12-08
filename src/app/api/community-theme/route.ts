import { createClient } from '@/utils/supabase/server'
import { readAuthUser } from '@/lib/auth-server'
import { getCommunityTheme } from '@/lib/community-theme-server'
import { logServerFailure } from '@/lib/server-errors'

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    const supabase = await createClient()
    const user = await readAuthUser(supabase)
    if (!user) return Response.json({}, { status: 401, headers })
    const { data: membership, error } = await supabase.from('community_memberships')
      .select('community_id').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error
    if (!membership) return Response.json({ communityId: null, theme: 'pink' }, { headers })
    const result = await getCommunityTheme(supabase, membership.community_id)
    if (result.failed) return Response.json({}, { status: 503, headers })
    return Response.json({ communityId: membership.community_id, theme: result.theme }, { headers })
  } catch (error) {
    logServerFailure('community.theme.refresh', error)
    return Response.json({}, { status: 503, headers })
  }
}
