'use server'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function saveReflection(
  communityId: string,
  weekStartDate: string,
  type: 'commitment' | 'review',
  content: string
) {
  const supabase = await createClient()
  if (!['commitment', 'review'].includes(type)) return { error: '유효하지 않은 기록 종류입니다.' }
  const moduleError = await moduleActionError(supabase, 'reflection', communityId)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { error: 'Unauthorized' }

  // Upsert reflection
  const { error } = await supabase
    .from('weekly_reflections')
    .upsert({
      user_id: user.id,
      community_id: communityId,
      week_start_date: weekStartDate,
      [type]: content,
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id, community_id, week_start_date' })

  if (error) return { error: error.message }

  revalidatePath('/app/reflection')
  revalidatePath('/app/dashboard')
  return { success: true }
}
