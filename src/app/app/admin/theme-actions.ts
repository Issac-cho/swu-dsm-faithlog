'use server'

import { createClient } from '@/utils/supabase/server'
import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'
import { isThemeId } from '@/lib/community-theme'
import { revalidatePath } from 'next/cache'

export async function updateCommunityTheme(communityId: string, theme: unknown) {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(communityId) || !isThemeId(theme)) {
      return expectedActionError('올바른 공동체와 테마를 선택해주세요.')
    }
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('updateCommunityTheme.auth', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')
    const { error } = await supabase.rpc('set_community_theme', { p_community_id: communityId, p_theme: theme })
    if (error) return actionFailure('updateCommunityTheme', error)
    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateCommunityTheme', error)
  }
}
