import Link from 'next/link'
import { ChevronRight, Settings, Palette, Users, Coins, Bell, HandHeart } from 'lucide-react'
import { adminGroups, adminHref } from '@/lib/admin-navigation'

const icons = [Settings, Palette, Users, Coins, Bell, HandHeart]

export default function AdminNavigation({ base, groups, groupId, taskId }: {
  base: string; groups: ReturnType<typeof adminGroups>; groupId?: string; taskId?: string
}) {
  const group = groups.find(group => group.id === groupId)
  const task = group?.tasks.find(task => task.id === taskId)
  return <>
    {group && <nav aria-label="관리자 탐색" className="flex flex-wrap items-center gap-2 text-sm">
      <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={base}>관리자 메뉴</Link>
      <span aria-hidden="true">/</span>
      {task ? <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={adminHref(base, group.id)}>{group.title}</Link>
        : <span aria-current="page">{group.title}</span>}
      {task && <><span aria-hidden="true">/</span><span aria-current="page">{task.title}</span></>}
    </nav>}
    {group && <h2 className="text-xl font-semibold">{task?.title || group.title}</h2>}
    {!task && <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
      {(group ? group.tasks.map(task => ({ ...task, description: '', href: adminHref(base, group.id, task.id), icon: ChevronRight }))
        : groups.map(item => ({ ...item, href: adminHref(base, item.id), icon: icons[['community', 'appearance', 'people', 'talents', 'messages', 'prayer'].indexOf(item.id)] })))
        .map(item => <Link key={item.id} href={item.href} className="flex min-h-20 min-w-0 items-center gap-3 rounded-xl border bg-card p-4 text-card-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <item.icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1"><span className="block font-semibold">{item.title}</span>
            {item.description && <span className="mt-1 block text-sm text-muted-foreground">{item.description}</span>}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>)}
    </div>}
  </>
}
