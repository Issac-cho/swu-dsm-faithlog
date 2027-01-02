import Link from 'next/link'
import { requireCommunityModule } from '@/lib/community-modules-server'
import { checkServerRead } from '@/lib/server-errors'
import { buttonVariants } from '@/components/ui/button'
import IntercessionBoard, { type PrayerRequest } from './IntercessionBoard'

export default async function IntercessionPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { supabase, membership } = await requireCommunityModule('intercession')
  const params = await searchParams
  const value = Number(params.page || 1)
  const page = Number.isSafeInteger(value) && value > 0 && value <= 1000000 ? value : 1
  const { data, error } = await supabase.rpc('list_intercession', { p_community: membership.community_id, p_offset: (page - 1) * 20 })
  checkServerRead('intercession.list', error)
  const requests = (data || []) as PrayerRequest[]
  const canModerate = ['admin', 'sub_admin'].includes(membership.role)

  return <div className="mx-auto max-w-2xl space-y-5 p-4 md:p-6">
    <h1 className="text-2xl font-bold">중보기도</h1>
    <IntercessionBoard key={membership.community_id} communityId={membership.community_id} requests={requests.slice(0, 20)} canModerate={canModerate} />
    {(page > 1 || requests.length > 20) && <nav aria-label="기도제목 페이지" className="flex items-center justify-center gap-3">
      {page > 1 && <Link className={buttonVariants({ variant: 'outline' })} href={`/app/intercession?page=${page - 1}`}>이전</Link>}
      <span className="text-sm text-muted-foreground">{page} 페이지</span>
      {requests.length > 20 && <Link className={buttonVariants({ variant: 'outline' })} href={`/app/intercession?page=${page + 1}`}>다음</Link>}
    </nav>}
  </div>
}
