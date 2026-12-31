'use server'

import { createClient } from '@/utils/supabase/server'
import { actionFailure, expectedActionError } from '@/lib/action-errors'
import { moduleActionError } from '@/lib/community-modules-server'
import { revalidatePath } from 'next/cache'

export async function updateCommunityNotice(communityId: string, body: unknown) {
  try {
    if (typeof body !== 'string' || Array.from(body).length > 300 || body.includes('\0')) return expectedActionError('공지 내용을 확인해주세요.')
    const supabase = await createClient()
    const denied = await moduleActionError(supabase, 'notice', communityId, true)
    if (denied) return denied
    const { error } = await supabase.rpc('set_community_notice', { p_community_id: communityId, p_body: body.trim() })
    if (error) return actionFailure('updateCommunityNotice', error)
    revalidatePath('/app', 'layout')
    return { success: true, error: undefined }
  } catch (error) {
    return actionFailure('updateCommunityNotice', error)
  }
}
