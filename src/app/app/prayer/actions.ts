'use server'

import { actionFailure, expectedActionError } from '@/lib/action-errors'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { prayerMinutes, validDate } from '@/lib/prayer'

export async function savePrayerRecord(campaign: string, date: string, hours: string, minutes: string, completed: boolean) {
  try {
    const total = prayerMinutes(hours, minutes)
    if (!validDate(date) || total === null || typeof completed !== 'boolean') return expectedActionError('유효한 날짜와 기도 시간(하루 최대 24시간)을 입력해주세요.')
    const supabase = await createClient()
    const { error } = await supabase.rpc('save_prayer_record', { p_campaign: campaign, p_date: date, p_minutes: total, p_completed: completed })
    if (error) return actionFailure('savePrayerRecord', error)
    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('savePrayerRecord', error)
  }
}

export async function savePrayerCampaign(communityId: string, id: string | null, start: string, end: string, hours: string) {
  try {
    const target = Number(hours) * 60
    if (!validDate(start) || !validDate(end) || start > end || typeof hours !== 'string' || !/^\d+$/.test(hours) || !Number.isSafeInteger(target) || target <= 0 || target > 2147483647) {
      return expectedActionError('기간과 목표 시간을 확인해주세요. 목표 시간은 양의 정수로 입력해주세요.')
    }
    const supabase = await createClient()
    const { error } = await supabase.rpc('save_prayer_campaign', { p_community_id: communityId, p_id: id, p_start: start, p_end: end, p_target: target })
    if (error) return actionFailure('savePrayerCampaign', error)
    revalidatePath('/app', 'layout')
    return { error: undefined, success: true }
  } catch (error) {
    return actionFailure('savePrayerCampaign', error)
  }
}
