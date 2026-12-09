import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { checkServerRead } from '@/lib/server-errors'
import ContactManager from './ContactManager'

export default async function OperatorContactPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const db = await createClient()
  const { data: { user }, error: authError } = await db.auth.getUser()
  checkServerRead('operator.contact.auth', authError)
  if (!user) redirect('/login')
  const { data: operator, error } = await db.from('system_operators').select('user_id').eq('user_id', user.id).maybeSingle()
  checkServerRead('operator.contact.authorization', error)
  if (!operator) redirect('/app/settings')
  const { data: preference, error: preferenceError } = await db.from('operator_contact_preferences').select('enabled').eq('user_id', user.id).maybeSingle()
  const { count, error: countError } = await db.from('operator_inquiries').select('id', { count: 'exact', head: true }).is('read_at', null)
  checkServerRead('operator.contact.preferences', preferenceError || countError)
  const params = await searchParams
  return <ContactManager initialEnabled={preference?.enabled || false} initialUnread={count || 0} initialTab={params.tab === 'inquiries' ? 'inquiries' : 'posts'} />
}
