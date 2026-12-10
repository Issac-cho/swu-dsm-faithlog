'use client'

import Link from 'next/link'
import { Bell } from 'lucide-react'
import { usePostUnread } from './PostUnreadProvider'
import { unreadBadgeLabel } from '@/lib/post-unread'

export default function OperatorPostBell() {
  const { count, error } = usePostUnread()
  const label = `운영자 공지${count === null ? '' : `, 읽지 않은 소식 ${count}개`}${error ? ', 개수 갱신 실패' : ''}`
  return <Link href="/app/contact" aria-label={label} title={error ? '미확인 개수를 갱신하지 못했습니다. 공지 화면에서 다시 확인해주세요.' : label}
    className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-full border hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
    <Bell aria-hidden="true" className="size-5" />
    {count !== null && count > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1 text-[11px] leading-5 font-bold text-white">{unreadBadgeLabel(count)}</span>}
  </Link>
}
