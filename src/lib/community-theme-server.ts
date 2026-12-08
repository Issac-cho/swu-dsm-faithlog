import 'server-only'

import { createClient } from '@/utils/supabase/server'
import { isThemeId, type ThemeId } from './community-theme'
import { logServerFailure } from './server-errors'

export type CommunityThemeResult = { theme: ThemeId; failed: boolean }

export async function getCommunityTheme(
  supabase: Awaited<ReturnType<typeof createClient>>, communityId: string,
): Promise<CommunityThemeResult> {
  try {
    const { data, error } = await supabase.from('community_themes')
      .select('theme').eq('community_id', communityId).maybeSingle()
    if (error) throw error
    if (data && !isThemeId(data.theme)) throw { code: 'INVALID_CONFIGURATION' }
    return { theme: data?.theme || 'pink', failed: false }
  } catch (error) {
    logServerFailure('community.theme.read', error)
    return { theme: 'pink', failed: true }
  }
}
