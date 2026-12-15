'use server'

import { createClient } from '@/utils/supabase/server'
import { actionFailure, expectedActionError } from '@/lib/action-errors'
import { closureEnabled } from '@/lib/community-closure-server'
import { revalidatePath } from 'next/cache'

export async function changeClosure(community: string, action: 'schedule' | 'cancel' | 'retry' | 'leave', request: string, name = '', confirmed = false) {
  if (!closureEnabled()) return expectedActionError('공동체 폐쇄 기능은 준비 중입니다.')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(community) || !/^[0-9a-f-]{36}$/i.test(request) || !['schedule', 'cancel', 'retry', 'leave'].includes(action)) return expectedActionError('요청을 확인해주세요.')
  try {
    const db = await createClient()
    const { data: auth, error: authError } = await db.auth.getUser()
    if (authError) return actionFailure('changeClosure', authError)
    if (!auth.user) return expectedActionError('로그인이 필요합니다.')
    const fn = action === 'schedule' ? 'schedule_community_closure' : action === 'cancel' ? 'cancel_community_closure' : action === 'retry' ? 'retry_community_closure' : 'leave_closed_community'
    const args = action === 'schedule' ? { p_community: community, p_request: request, p_name: name, p_confirm: confirmed }
      : action === 'cancel' ? { p_community: community, p_request: request } : { p_community: community }
    const { error } = await db.rpc(fn, args)
    if (error) return actionFailure('changeClosure', error)
    revalidatePath('/app', 'layout')
    return { success: true as const, error: undefined }
  } catch (error) { return actionFailure('changeClosure', error) }
}
