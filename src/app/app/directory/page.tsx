import { logServerFailure } from '@/lib/server-errors'
import { requireCommunityModule } from '@/lib/community-modules-server'
import { canViewMemberHistory, hasModule } from '@/lib/community-modules'
import { Card, CardContent } from '@/components/ui/card'
import { BookOpen } from 'lucide-react'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export default async function DirectoryPage() {
  const { supabase, user, membership, modules } = await requireCommunityModule('directory')

  // Fetch my membership
  const { data: membershipDisplay } = await supabase
    .from('community_memberships')
    .select('community_id, role, cell_id, community:communities(name)')
    .eq('id', membership.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  const isAdmin = membership.role === 'admin' || membership.role === 'sub_admin'

  // Fetch shepherd relationships for the current user
  const { data: myRelationships } = hasModule(modules, 'shepherd') ? await supabase
    .from('shepherd_relationships')
    .select('shepherd_id, sheep_id')
    .eq('community_id', membership.community_id)
    .or(`shepherd_id.eq.${user.id},sheep_id.eq.${user.id}`) : { data: [] }

  const allowedUserIds = new Set<string>()
  allowedUserIds.add(user.id)
  myRelationships?.forEach(r => {
    allowedUserIds.add(r.shepherd_id)
    allowedUserIds.add(r.sheep_id)
  })

  // Fetch all members in this community
  const { data: members } = await supabase
    .from('community_memberships')
    .select('user_id, role, cell_id, cell:cells(name), profile:profiles(name, avatar_icon)')
    .eq('community_id', membership.community_id)
    .order('created_at', { ascending: true })

  // Fetch talent totals per user — only for admin/sub_admin
  const talentMap = new Map<string, number>()
  if (isAdmin && hasModule(modules, 'talent')) {
    const { data: totals, error: rpcError } = await supabase.rpc('get_community_member_talent_totals', {
      p_community_id: membership.community_id
    })

    if (!rpcError && totals) {
      totals.forEach((row: { user_id: string; total_talent: number }) => {
        talentMap.set(row.user_id, Number(row.total_talent))
      })
    } else {
      if (rpcError) {
        logServerFailure('directory.talent_totals.read', rpcError, undefined, '/app/directory')
      }
      // Fallback in case RPC is not yet created in DB
      const { data: transactions } = await supabase
        .from('talent_transactions')
        .select('user_id, amount')
        .eq('community_id', membership.community_id)
        .is('deleted_at', null)

      transactions?.forEach(tx => {
        talentMap.set(tx.user_id, (talentMap.get(tx.user_id) || 0) + tx.amount)
      })
    }
  }

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen className="w-6 h-6 text-primary" />
          주소록
        </h1>
        <p className="text-muted-foreground mt-1">
          {(membershipDisplay?.community as any)?.name} 공동체에 소속된 모든 유저입니다.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {members?.map(member => {
          const profile = member.profile as any
          const name = profile?.name || '이름 없음'
          const avatar = profile?.avatar_icon || '👤'
          const cellName = (member.cell as any)?.name
          const talent = talentMap.get(member.user_id) ?? 0

          const canViewHistory = canViewMemberHistory(modules,
            { userId: user.id, role: membership.role, cellId: membership.cell_id },
            { userId: member.user_id, cellId: member.cell_id }, allowedUserIds.has(member.user_id))

          return (
            <Card key={member.user_id} className="overflow-hidden hover:shadow-md transition-shadow">
              <CardContent className="p-4 flex flex-col items-center text-center space-y-3">
                <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center text-3xl shadow-sm">
                  {avatar}
                </div>
                <div>
                  <div className="font-bold">{name}</div>
                  <div className="text-xs text-muted-foreground flex flex-wrap items-center justify-center gap-1 mt-1">
                    {member.role === 'admin' && (
                      <span className="bg-primary/10 text-primary px-1.5 py-0.5 rounded text-xs font-bold">
                        관리자
                      </span>
                    )}
                    {member.role === 'sub_admin' && (
                      <span className="bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded text-xs font-semibold">
                        부관리자
                      </span>
                    )}
                    {hasModule(modules, 'cell') && <span>{cellName || '셀 미배정'}</span>}
                  </div>
                  {isAdmin && hasModule(modules, 'talent') && (
                    <div className="text-xs font-semibold text-yellow-600 mt-1">
                      💰 {talent} T
                    </div>
                  )}
                </div>
                {canViewHistory && (
                  <Link 
                    href={`/app/history?userId=${member.user_id}`}
                    className="mt-2 text-xs text-primary font-medium hover:underline bg-primary/5 px-3 py-1 rounded-full"
                  >
                    기록 보기
                  </Link>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
