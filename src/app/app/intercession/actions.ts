'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { moduleActionError } from '@/lib/community-modules-server'
import { actionFailure, expectedActionError } from '@/lib/action-errors'

export async function mutateIntercession(communityId: string, id: string, operation: 'create' | 'edit' | 'delete' | 'participate', body?: string, participated?: boolean) {
  try {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) || !['create', 'edit', 'delete', 'participate'].includes(operation)) return expectedActionError('기도제목을 확인해주세요.')
    if ((operation === 'create' || operation === 'edit') && (typeof body !== 'string' || !body.trim() || Array.from(body).length > 2000 || body.includes('\0'))) return expectedActionError('기도제목을 확인해주세요.')
    if (operation === 'participate' && typeof participated !== 'boolean') return expectedActionError('기도 참여 상태를 확인해주세요.')
    const supabase = await createClient()
    const denied = await moduleActionError(supabase, 'intercession', communityId)
    if (denied) return denied
    const { error } = await supabase.rpc('mutate_intercession', {
      p_community: communityId, p_id: id, p_operation: operation,
      p_body: operation === 'create' || operation === 'edit' ? body!.trim() : null,
      p_participated: operation === 'participate' ? participated : null,
    })
    if (error) return actionFailure('mutateIntercession', error)
    revalidatePath('/app/intercession')
    return { success: true, error: undefined }
  } catch (error) {
    return actionFailure('mutateIntercession', error)
  }
}
