'use server'

import { expectedActionError } from '@/lib/action-errors'
import { contactAction } from '@/lib/contact-action'
import { validUuid } from '@/lib/notification-items'
import { validContactText, type Inquiry, type OperatorPost } from '@/lib/operator-contact'
import { revalidatePath } from 'next/cache'

export async function contactPosts(offset: number, management = false) {
  if (!Number.isInteger(offset) || offset < 0 || typeof management !== 'boolean') return expectedActionError('요청을 확인해주세요.')
  return contactAction('contactPosts', 'read', async (db, userId, step) => {
    if (management) {
      const { data: operator } = await step('authorization', () => db.from('system_operators').select('user_id').eq('user_id', userId).maybeSingle())
      if (!operator) return expectedActionError('운영자 권한이 필요합니다.')
    }
    const { data } = await step('db.read', () => {
      let query = db.from('operator_posts').select('id,kind,title,state,published_at,updated_at,created_at')
      if (!management) query = query.eq('state', 'published')
      return query.order(management ? 'created_at' : 'published_at', { ascending: false }).order('id').range(offset, offset + 19)
    })
    return { data: data as Omit<OperatorPost, 'body'>[], error: undefined }
  })
}

export async function contactPost(id: string, management = false) {
  if (!validUuid(id) || typeof management !== 'boolean') return expectedActionError('요청을 확인해주세요.')
  return contactAction('contactPost', 'read', async (db, _userId, step) => {
    const { data } = await step('db.read', () => {
      let query = db.from('operator_posts').select('*').eq('id', id)
      if (!management) query = query.eq('state', 'published')
      return query.maybeSingle()
    })
    if (!data) return expectedActionError('현재 볼 수 없는 공지입니다.')
    return { data: data as OperatorPost, error: undefined }
  })
}

export async function submitInquiry(id: string, title: string, body: string) {
  if (!validUuid(id) || !validContactText(title, body, 5000)) return expectedActionError('제목은 1~100자, 본문은 1~5,000자로 입력해주세요.')
  return contactAction('submitInquiry', 'write', async (db, _userId, step) => {
    await step('db.mutation', () => db.rpc('submit_operator_inquiry', { p_id: id, p_title: title.trim(), p_body: body.trim() }))
    await step('cache.revalidate', () => revalidatePath('/app/operator/contact'))
    return { success: true as const, error: undefined }
  })
}

export async function savePost(id: string, kind: string, title: string, body: string, state: string) {
  if (!validUuid(id) || !['update', 'notice'].includes(kind) || !['draft', 'published', 'hidden'].includes(state) || !validContactText(title, body, 20000)) return expectedActionError('공지 구분·상태·제목·본문을 확인해주세요.')
  return contactAction('savePost', 'write', async (db, _userId, step) => {
    await step('db.mutation', () => db.rpc('save_operator_post', { p_id: id, p_kind: kind, p_title: title.trim(), p_body: body.trim(), p_state: state }))
    await step('cache.revalidate', () => revalidatePath('/app/contact'))
    return { success: true as const, error: undefined }
  })
}

export async function deleteDraft(id: string) {
  if (!validUuid(id)) return expectedActionError('요청을 확인해주세요.')
  return contactAction('deleteDraft', 'write', async (db, _userId, step) => {
    await step('db.mutation', () => db.rpc('delete_operator_draft', { p_id: id }))
    return { success: true as const, error: undefined }
  })
}

export async function inquiryList(offset: number, unread: boolean) {
  if (!Number.isInteger(offset) || offset < 0 || typeof unread !== 'boolean') return expectedActionError('요청을 확인해주세요.')
  return contactAction('inquiryList', 'read', async (db, _userId, step) => {
    const { data } = await step('db.read', () => {
      let query = db.from('operator_inquiries').select('id,title,sender,created_at,read_at,read_by')
      if (unread) query = query.is('read_at', null)
      return query.order('created_at', { ascending: false }).order('id').range(offset, offset + 19)
    })
    return { data: data as Omit<Inquiry, 'body'>[], error: undefined }
  })
}

export async function readInquiry(id: string) {
  if (!validUuid(id)) return expectedActionError('요청을 확인해주세요.')
  return contactAction('readInquiry', 'write', async (db, _userId, step) => {
    const { data } = await step('db.mutation', () => db.rpc('read_operator_inquiry', { p_id: id }))
    await step('cache.revalidate', () => revalidatePath('/app/operator'))
    return { data: data as Inquiry, error: undefined }
  })
}

export async function setContactPreference(enabled: boolean) {
  if (typeof enabled !== 'boolean') return expectedActionError('수신 설정을 확인해주세요.')
  return contactAction('setContactPreference', 'write', async (db, _userId, step) => {
    await step('db.mutation', () => db.rpc('set_operator_contact_preference', { p_enabled: enabled }))
    return { success: true as const, error: undefined }
  })
}
