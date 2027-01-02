export default function Loading() {
  return <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-6" role="status" aria-label="기도제목 불러오는 중">
    <h1 className="text-2xl font-bold">중보기도</h1>
    <div className="h-12 w-full animate-pulse rounded-lg bg-muted" />
    <div className="h-40 w-full animate-pulse rounded-xl bg-muted" />
    <div className="h-40 w-full animate-pulse rounded-xl bg-muted" />
  </div>
}
