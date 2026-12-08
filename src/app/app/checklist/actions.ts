'use server'

import { actionFailure, expectedActionError, isSignedOutError } from '@/lib/action-errors'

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
  try {
    if (!isDateWithinSevenDays(date)) return expectedActionError('수정 가능한 기간이 지났거나 유효하지 않은 날짜입니다.')

    const supabase = await createClient()
    const { data: item, error: itemError } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
    if (itemError) return actionFailure('toggleRecord.preflight.checklist_items', itemError)
    const { data: { user: owner }, error: ownerError } = await supabase.auth.getUser()
    if (ownerError && !isSignedOutError(ownerError)) return actionFailure('toggleRecord.preflight.auth', ownerError)
    if (!owner) return expectedActionError('로그인이 필요합니다.')
    if (!item || item.user_id !== owner.id) return expectedActionError('기록 접근 권한이 없습니다.')
    const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
    if (moduleError) return moduleError

    const { error } = await supabase.rpc('toggle_checklist_record', {
      p_item_id: itemId,
      p_date: date,
      p_completed: completed
    })

    if (error) return actionFailure('toggleRecord', error)

    revalidatePath('/app/prayer')
    revalidatePath('/app/checklist')
    revalidatePath('/app/history')
    revalidatePath('/app/dashboard')
    revalidatePath('/app/directory')
    revalidatePath('/app/cell')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('toggleRecord', error)
  }
}

// Update checklist record memo
export async function updateRecordMemo(itemId: string, date: string, memo: string) {
  try {
    if (!isDateWithinSevenDays(date)) return expectedActionError('수정 가능한 기간이 지났거나 유효하지 않은 날짜입니다.')

    const supabase = await createClient()
    const { data: item, error: itemError } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
    if (itemError) return actionFailure('updateRecordMemo.preflight.checklist_items', itemError)
    const { data: { user: owner }, error: ownerError } = await supabase.auth.getUser()
    if (ownerError && !isSignedOutError(ownerError)) return actionFailure('updateRecordMemo.preflight.auth', ownerError)
    if (!owner) return expectedActionError('로그인이 필요합니다.')
    if (!item || item.user_id !== owner.id) return expectedActionError('기록 접근 권한이 없습니다.')
    const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
    if (moduleError) return moduleError

    const user = owner

    // Check if record exists
    const { data: existing, error: existingError } = await supabase
      .from('checklist_records')
      .select('id')
      .eq('user_id', user.id)
      .eq('checklist_item_id', itemId)
      .eq('record_date', date)
      .maybeSingle()
    if (existingError) return actionFailure('updateRecordMemo.preflight.checklist_records', existingError)

    if (existing) {
      // Update existing
      const { data: affected, error } = await supabase
        .from('checklist_records')
        .update({ memo, updated_at: new Date().toISOString() })
        .eq('id', existing.id).select('id').maybeSingle()

      if (error) return actionFailure('updateRecordMemo', error)
      if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')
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

      if (error) return actionFailure('updateRecordMemo', error)
    }

    // Only revalidate history — local state handles the checklist UI without a re-render
    revalidatePath('/app/history')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('updateRecordMemo', error)
  }
}

// Add a custom item
export async function addCustomItem(communityId: string, name: string) {
  try {
    const supabase = await createClient()
    const moduleError = await moduleActionError(supabase, 'checklist', communityId)
    if (moduleError) return moduleError
    if (!name.trim()) return expectedActionError('항목 이름을 입력해주세요.')

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('addCustomItem.preflight.auth', authError)
    if (!user) return expectedActionError('Unauthorized')

    // Check if an active item with the same name exists
    const { data: existingActive, error: existingActiveError } = await supabase
      .from('checklist_items')
      .select('id')
      .eq('user_id', user.id)
      .eq('community_id', communityId)
      .eq('name', name)
      .eq('type', 'CUSTOM')
      .is('deleted_at', null)
      .maybeSingle()
    if (existingActiveError) return actionFailure('addCustomItem.preflight.checklist_items', existingActiveError)

    if (existingActive) {
      return expectedActionError('이미 동일한 이름의 커스텀 항목이 존재합니다.')
    }

    // Get max sort_order
    const { data: items, error: itemsError } = await supabase
      .from('checklist_items')
      .select('sort_order')
      .eq('user_id', user.id)
      .eq('community_id', communityId)
      .order('sort_order', { ascending: false })
      .limit(1)
    if (itemsError) return actionFailure('addCustomItem.preflight.checklist_items', itemsError)

    const nextOrder = items && items.length > 0 ? items[0].sort_order + 1 : 5

    const { error } = await supabase.from('checklist_items').insert({
      user_id: user.id,
      community_id: communityId,
      name,
      type: 'CUSTOM',
      sort_order: nextOrder
    })

    if (error) return actionFailure('addCustomItem', error)

    revalidatePath('/app/prayer')
    revalidatePath('/app/checklist')
    revalidatePath('/app/history')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('addCustomItem', error)
  }
}

// Soft-delete a custom item
export async function deleteCustomItem(itemId: string) {
  try {
    const supabase = await createClient()
    const { data: item, error: itemError } = await supabase.from('checklist_items').select('community_id, user_id').eq('id', itemId).maybeSingle()
    if (itemError) return actionFailure('deleteCustomItem.preflight.checklist_items', itemError)
    const { data: { user: owner }, error: ownerError } = await supabase.auth.getUser()
    if (ownerError && !isSignedOutError(ownerError)) return actionFailure('deleteCustomItem.preflight.auth', ownerError)
    if (!owner) return expectedActionError('로그인이 필요합니다.')
    if (!item || item.user_id !== owner.id) return expectedActionError('기록 접근 권한이 없습니다.')
    const moduleError = await moduleActionError(supabase, 'checklist', item.community_id)
    if (moduleError) return moduleError

    const user = owner

    const { data: affected, error } = await supabase
      .from('checklist_items')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', itemId)
      .eq('user_id', user.id)
      .eq('type', 'CUSTOM').select('id').maybeSingle()

    if (error) return actionFailure('deleteCustomItem', error)
    if (!affected) return expectedActionError('대상이 변경되었거나 처리 권한이 없습니다. 새로고침 후 확인해주세요.')

    revalidatePath('/app/prayer')
    revalidatePath('/app/checklist')
    revalidatePath('/app/history')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('deleteCustomItem', error)
  }
}
