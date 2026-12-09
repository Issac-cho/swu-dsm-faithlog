import { createClient } from '@/utils/supabase/server'
import { getCommunityModules } from '@/lib/community-modules-server'
import { hasModule } from '@/lib/community-modules'
import { NextResponse } from 'next/server'
import { checkServerRead } from '@/lib/server-errors'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const campaign = url.searchParams.get('campaign') || ''
  const item = url.searchParams.get('item') || ''
  const event = url.searchParams.get('event') || ''
  if (!/^[0-9a-f-]{36}$/i.test(campaign || item || event)) return NextResponse.redirect(new URL('/app/dashboard', url))
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, url))
  if (event) {
    const { data: record, error } = await db.from('engagement_events').select('id,kind,community_id,checklist_item_id').eq('id', event).maybeSingle()
    checkServerRead('notifications.open.engagement', error)
    if (!record) return NextResponse.redirect(new URL('/app/notifications/unavailable', url))
    return NextResponse.redirect(new URL(record.kind === 'checklist_reminder'
      ? `/app/checklist?community=${record.community_id}#checklist-${record.checklist_item_id}`
      : `/app/cell/ranking?community=${record.community_id}&event=${record.id}`, url))
  }
  if (item) return NextResponse.redirect(new URL(`/app/notifications/detail/${item}`, url))
  const { data: membership } = await db.from('community_memberships').select('community_id').eq('user_id', user.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  const { data: record } = await db.from('prayer_campaigns').select('community_id').eq('id', campaign).maybeSingle()
  if (membership && record && record.community_id === membership.community_id) {
    const modules = await getCommunityModules(db, record.community_id)
    if (hasModule(modules, 'prayer')) return NextResponse.redirect(new URL(`/app/prayer?campaign=${campaign}`, url))
  }
  return NextResponse.redirect(new URL('/app/notifications/unavailable', url))
}
