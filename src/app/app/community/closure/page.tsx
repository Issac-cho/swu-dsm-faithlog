import Link from 'next/link'
import { createClient } from '@/utils/supabase/server'
import { readAuthUser } from '@/lib/auth-server'
import { closureStatus, closureEnabled } from '@/lib/community-closure-server'
import { checkServerRead } from '@/lib/server-errors'
import { redirect, notFound } from 'next/navigation'
import CommunityClosureControls from '@/components/CommunityClosureControls'

export default async function ClosurePage() {
  if (!closureEnabled()) notFound()
  const db = await createClient()
  const user = await readAuthUser(db)
  if (!user) redirect('/login')
  const { data, error } = await db.from('community_memberships').select('community_id').eq('user_id', user.id).order('created_at', { ascending: false })
  checkServerRead('community.closure.memberships', error)
  const states = await Promise.all((data || []).map(async m => ({ community: m.community_id, status: await closureStatus(db, m.community_id) })))
  return <div className="space-y-6 p-4 md:p-6"><h1 className="text-2xl font-bold">공동체 폐쇄 관리</h1>
    {states.map(({ community, status }) => status && <CommunityClosureControls key={community + status.requestId + status.state} community={community} status={status} />)}
    {!states.length && <p>소속된 공동체가 없습니다.</p>}
    <Link href="/app/community/join" className="underline">공동체 가입 화면으로</Link>
  </div>
}
