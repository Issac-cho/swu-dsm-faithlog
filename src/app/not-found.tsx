import Link from 'next/link'

export default function NotFound() {
  return <section className="mx-auto max-w-lg space-y-4 p-6 py-20">
    <h1 className="text-2xl font-bold">페이지를 이용할 수 없습니다</h1>
    <p>주소가 올바르지 않거나, 항목이 삭제되었거나, 공동체에서 사용하지 않는 기능입니다.</p>
    <Link href="/app/dashboard" className="underline">홈으로 이동</Link>
  </section>
}
