'use server'

import { createClient } from '@/utils/supabase/server'
import { actionFailure, expectedActionError } from '@/lib/action-errors'
import { validUuid } from '@/lib/notification-items'
import { validContactText, type Inquiry, type OperatorPost } from '@/lib/operator-contact'
import { revalidatePath } from 'next/cache'

export async function contactPosts(offset: number, management = false) {
  try {
    if (!Number.isInteger(offset) || offset < 0 || typeof management !== 'boolean') return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    const { data: { user }, error: authError } = await db.auth.getUser()
    if (authError) return actionFailure('contactPosts', authError)
    if (!user) return expectedActionError('로그인이 필요합니다.')
    if (management) {
      const { data: operator, error } = await db.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
      if (error) return actionFailure('contactPosts', error)
      if (!operator) return expectedActionError('운영자 권한이 필요합니다.')
    }
    let query = db.from('operator_posts').select('id,kind,title,state,published_at,updated_at,created_at')
    if (!management) query = query.eq('state', 'published')
    const { data, error } = await query.order(management ? 'created_at' : 'published_at', { ascending: false }).order('id').range(offset, offset + 19)
    if (error) return actionFailure('contactPosts', error)
    return { data: data as Omit<OperatorPost, 'body'>[], error: undefined }
  } catch (error) { return actionFailure('contactPosts', error) }
}

export async function contactPost(id: string, management = false) {
  try {
    if (!validUuid(id) || typeof management !== 'boolean') return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    let query = db.from('operator_posts').select('*').eq('id', id)
    if (!management) query = query.eq('state', 'published')
    const { data, error } = await query.maybeSingle()
    if (error) return actionFailure('contactPost', error)
    if (!data) return expectedActionError('현재 볼 수 없는 공지입니다.')
    return { data: data as OperatorPost, error: undefined }
  } catch (error) { return actionFailure('contactPost', error) }
}

export async function submitInquiry(id: string, title: string, body: string) {
  try {
    if (!validUuid(id) || !validContactText(title, body, 5000)) return expectedActionError('제목은 1~100자, 본문은 1~5,000자로 입력해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('submit_operator_inquiry', { p_id: id, p_title: title.trim(), p_body: body.trim() })
    if (error) return actionFailure('submitInquiry', error)
    revalidatePath('/app/operator/contact')
    return { success: true, error: undefined }
  } catch (error) { return actionFailure('submitInquiry', error) }
}

export async function savePost(id: string, kind: string, title: string, body: string, state: string) {
  try {
    if (!validUuid(id) || !['update', 'notice'].includes(kind) || !['draft', 'published', 'hidden'].includes(state) || !validContactText(title, body, 20000)) return expectedActionError('공지 구분·상태·제목·본문을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('save_operator_post', { p_id: id, p_kind: kind, p_title: title.trim(), p_body: body.trim(), p_state: state })
    if (error) return actionFailure('savePost', error)
    revalidatePath('/app/contact')
    return { success: true, error: undefined }
  } catch (error) { return actionFailure('savePost', error) }
}

export async function deleteDraft(id: string) {
  try {
    if (!validUuid(id)) return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('delete_operator_draft', { p_id: id })
    if (error) return actionFailure('deleteDraft', error)
    return { success: true, error: undefined }
  } catch (error) { return actionFailure('deleteDraft', error) }
}

export async function inquiryList(offset: number, unread: boolean) {
  try {
    if (!Number.isInteger(offset) || offset < 0 || typeof unread !== 'boolean') return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    let query = db.from('operator_inquiries').select('id,title,sender,created_at,read_at,read_by')
    if (unread) query = query.is('read_at', null)
    const { data, error } = await query.order('created_at', { ascending: false }).order('id').range(offset, offset + 19)
    if (error) return actionFailure('inquiryList', error)
    return { data: data as Omit<Inquiry, 'body'>[], error: undefined }
  } catch (error) { return actionFailure('inquiryList', error) }
}

export async function readInquiry(id: string) {
  try {
    if (!validUuid(id)) return expectedActionError('요청을 확인해주세요.')
    const db = await createClient()
    const { data, error } = await db.rpc('read_operator_inquiry', { p_id: id })
    if (error) return actionFailure('readInquiry', error)
    revalidatePath('/app/operator')
    return { data: data as Inquiry, error: undefined }
  } catch (error) { return actionFailure('readInquiry', error) }
}

export async function setContactPreference(enabled: boolean) {
  try {
    if (typeof enabled !== 'boolean') return expectedActionError('수신 설정을 확인해주세요.')
    const db = await createClient()
    const { error } = await db.rpc('set_operator_contact_preference', { p_enabled: enabled })
    if (error) return actionFailure('setContactPreference', error)
    return { success: true, error: undefined }
  } catch (error) { return actionFailure('setContactPreference', error) }
}
