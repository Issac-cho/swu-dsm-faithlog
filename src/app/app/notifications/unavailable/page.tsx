import Link from 'next/link'

export default function UnavailableNotificationPage() {
  return <div className="p-6 space-y-4">
    <h1 className="text-xl font-bold">이 알림의 내용을 열 수 없습니다</h1>
    <p>공동체 소속이나 사용 중인 기능이 바뀌었거나, 연결된 일천번제 차수가 삭제되었을 수 있습니다.</p>
    <Link href="/app/dashboard" className="underline">대시보드로 이동</Link>
  </div>
}
