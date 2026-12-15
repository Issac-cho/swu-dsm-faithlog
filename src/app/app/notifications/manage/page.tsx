import { closureStatus } from '@/lib/community-closure-server'
import { closureFrozen } from '@/lib/community-closure'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { isNotificationKind, validUuid, type NotificationItem } from '@/lib/notification-items'
import NotificationManager from '../NotificationManager'

export default async function ManageNotifications({ searchParams }: { searchParams: Promise<{ kind?: string; community?: string; returnTo?: string }> }) {
  const params = await searchParams
  const kind = params.kind || 'personal'
  const community = params.community || null
  if (!isNotificationKind(kind) || (kind === 'community_announcement' ? !validUuid(community) : community !== null)) redirect('/app/notifications/unavailable')
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) redirect('/login')
  const { data, error } = await db.rpc('notification_management', { p_kind: kind, p_community: community })
  if (error) return <div className="p-6"><h1 className="text-lg font-semibold">알림을 관리할 수 없습니다</h1><p>관리 권한과 DB 마이그레이션, 연결 상태를 확인해주세요.</p></div>
  const allowedReturns = ['/app/admin?group=messages&task=announcements', `/app/operator/communities/${community}/manage?group=messages&task=announcements`]
  const backHref = kind === 'community_announcement' && params.returnTo && allowedReturns.includes(params.returnTo) ? params.returnTo : undefined
  const closure = community ? await closureStatus(db, community) : null
  const manager = <NotificationManager backHref={backHref} kind={kind} community={community} label={kind === 'community_announcement' ? `${data.label} 공지 알림` : data.label} active={data.active} items={data.items as NotificationItem[]} />
  return closureFrozen(closure) ? <fieldset className="min-w-0" disabled>{manager}</fieldset> : manager
}
