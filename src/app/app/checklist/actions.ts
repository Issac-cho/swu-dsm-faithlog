'use server'

import { moduleActionError } from '@/lib/community-modules-server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { subDays, format } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'

function isDateWithinSevenDays(dateStr: string): boolean {
  const today = new Date()
  const todayInKST = formatInTimeZone(today, 'Asia/Seoul', 'yyyy-MM-dd')
  
  const [year, month, day] = todayInKST.split('-').map(Number)
  const localToday = new Date(year, month - 1, day)
  const minDateStr = format(subDays(localToday, 6), 'yyyy-MM-dd')

  return dateStr >= minDateStr && dateStr <= todayInKST
}

// Toggle a checklist record
export async function toggleRecord(itemId: string, date: string, completed: boolean) {
  if (!isDateWithinSevenDays(date)) return { error: '수정 가능한 기간이 지났거나 유효하지 않은 날짜입니다.' }
  
  const supabase = await createClient()
  const { data: item } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
  const { data: { user: owner } } = await supabase.auth.getUser()
  if (!item || item.user_id !== owner?.id) return { error: '기록 접근 권한이 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { error } = await supabase.rpc('toggle_checklist_record', {
    p_item_id: itemId,
    p_date: date,
    p_completed: completed
  })

  if (error) return { error: error.message }

  revalidatePath('/app/prayer')
  revalidatePath('/app/checklist')
  revalidatePath('/app/history')
  revalidatePath('/app/dashboard')
  revalidatePath('/app/directory')
  revalidatePath('/app/cell')
  return { success: true }
}

// Update checklist record memo
export async function updateRecordMemo(itemId: string, date: string, memo: string) {
  if (!isDateWithinSevenDays(date)) return { error: '수정 가능한 기간이 지났거나 유효하지 않은 날짜입니다.' }
  
  const supabase = await createClient()
  const { data: item } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
  const { data: { user: owner } } = await supabase.auth.getUser()
  if (!item || item.user_id !== owner?.id) return { error: '기록 접근 권한이 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // Check if record exists
  const { data: existing } = await supabase
    .from('checklist_records')
    .select('id')
    .eq('user_id', user.id)
    .eq('checklist_item_id', itemId)
    .eq('record_date', date)
    .single()

  if (existing) {
    // Update existing
    const { error } = await supabase
      .from('checklist_records')
      .update({ memo, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
    
    if (error) return { error: error.message }
  } else {
    // Insert new with completed = false
    const { error } = await supabase
      .from('checklist_records')
      .insert({
        user_id: user.id,
        checklist_item_id: itemId,
        record_date: date,
        completed: false,
        memo
      })
      
    if (error) return { error: error.message }
  }

  // Only revalidate history — local state handles the checklist UI without a re-render
  revalidatePath('/app/history')
  return { success: true }
}

// Add a custom item
export async function addCustomItem(communityId: string, name: string) {
  const supabase = await createClient()
  const moduleError = await moduleActionError(supabase, 'checklist', communityId)
  if (moduleError) return { error: moduleError }
  if (!name.trim()) return { error: '항목 이름을 입력해주세요.' }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  // Check if an active item with the same name exists
  const { data: existingActive } = await supabase
    .from('checklist_items')
    .select('id')
    .eq('user_id', user.id)
    .eq('community_id', communityId)
    .eq('name', name)
    .eq('type', 'CUSTOM')
    .is('deleted_at', null)
    .maybeSingle()

  if (existingActive) {
    return { error: '이미 동일한 이름의 커스텀 항목이 존재합니다.' }
  }

  // Get max sort_order
  const { data: items } = await supabase
    .from('checklist_items')
    .select('sort_order')
    .eq('user_id', user.id)
    .eq('community_id', communityId)
    .order('sort_order', { ascending: false })
    .limit(1)

  const nextOrder = items && items.length > 0 ? items[0].sort_order + 1 : 5

  const { error } = await supabase.from('checklist_items').insert({
    user_id: user.id,
    community_id: communityId,
    name,
    type: 'CUSTOM',
    sort_order: nextOrder
  })

  if (error) return { error: error.message }
  
  revalidatePath('/app/prayer')
  revalidatePath('/app/checklist')
  revalidatePath('/app/history')
  return { success: true }
}

// Soft-delete a custom item
export async function deleteCustomItem(itemId: string) {
  const supabase = await createClient()
  const { data: item } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
  const { data: { user: owner } } = await supabase.auth.getUser()
  if (!item || item.user_id !== owner?.id) return { error: '기록 접근 권한이 없습니다.' }
  const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
  if (moduleError) return { error: moduleError }

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Unauthorized' }

  const { error } = await supabase
    .from('checklist_items')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', itemId)
    .eq('user_id', user.id)
    .eq('type', 'CUSTOM')

  if (error) return { error: error.message }
  
  revalidatePath('/app/prayer')
  revalidatePath('/app/checklist')
  revalidatePath('/app/history')
  return { success: true }
}
