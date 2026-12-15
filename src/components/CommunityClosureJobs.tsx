import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import { closureEnabled } from '@/lib/community-closure-server'
import { checkServerRead } from '@/lib/server-errors'
import { closureTime } from '@/lib/community-closure'
import CommunityClosureControls from './CommunityClosureControls'

type Job = { community: string; name: string | null; state: 'scheduled' | 'deleting' | 'failed' | 'deleted'; dueAt: string; attempts: number; reference: string | null }
export default async function CommunityClosureJobs({ db }: { db: SupabaseClient }) {
  if (!closureEnabled()) return null
  const { data, error } = await db.rpc('community_closure_jobs')
  checkServerRead('operator.closure.jobs', error)
  const jobs = data as Job[]
  const labels = { scheduled: '폐쇄 예정', deleting: '삭제 중', failed: '삭제 지연', deleted: '삭제 완료' }
  return <section className="space-y-4"><h2 className="text-xl font-bold">공동체 폐쇄 작업</h2>
    {!jobs.length && <p className="text-sm text-muted-foreground">예약된 폐쇄 작업이 없습니다.</p>}
    {jobs.map(job => <div className="space-y-3 rounded-xl border p-4" key={job.community}>
      <p className="break-words font-semibold">{job.name || job.community} · {labels[job.state]}</p>
      <p className="text-sm">폐쇄 예정: {closureTime(job.dueAt)} (한국 시간)</p>
      {job.state !== 'deleted' && <Link className="underline" href={`/app/operator/communities/${job.community}/manage?group=community&task=closure`}>폐쇄 예약 관리</Link>}
      {job.state === 'failed' && <CommunityClosureControls operator community={job.community} status={{ ...job, requestId: null, name: job.name, canManage: true, members: null, expired: true, ready: false }} />}
    </div>)}
  </section>
}
