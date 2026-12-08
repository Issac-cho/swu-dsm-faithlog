import { checkServerRead } from '@/lib/server-errors'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { koreanDateTime, validUuid } from '@/lib/notification-items'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export default async function NotificationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!validUuid(id)) redirect('/app/notifications/unavailable')
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(`/app/notifications/open?item=${id}`)}`)
  const { data: item, error } = await db.from('notification_items').select('id,kind,community_id,title,body,published_at,scheduled_at').eq('id', id).maybeSingle()
  checkServerRead('page.app.notifications.detail.id.error', error)
  if (!item) redirect('/app/notifications/unavailable')
  const { data: community } = item.community_id ? await db.from('communities').select('name').eq('id', item.community_id).maybeSingle() : { data: null }
  const label = item.kind === 'personal' ? '개인 알림' : item.kind === 'operator_announcement' ? '운영자 알림' : `${community?.name || '공동체'} 공지`
  return <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-6">
    <Card><CardHeader><p className="text-sm text-muted-foreground">{label}</p><CardTitle className="break-words">{item.title}</CardTitle>
      <p className="text-xs text-muted-foreground">{koreanDateTime(item.published_at || item.scheduled_at)} (한국 시간)</p></CardHeader>
      <CardContent><p className="whitespace-pre-wrap break-words leading-relaxed">{item.body}</p></CardContent></Card>
    <Link href="/app/settings" className="underline">알림 수신 설정</Link>
  </div>
}
