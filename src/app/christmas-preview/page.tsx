import { notFound } from 'next/navigation'
import { ChristmasCard, ChristmasEffects } from '@/components/ChristmasEffects'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export default function ChristmasPreview() {
  if (process.env.NODE_ENV !== 'development') notFound()

  return <ChristmasEffects preview>
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 flex min-h-16 items-center justify-between border-b bg-background px-4 md:px-6">
        <button data-christmas-logo className="text-lg font-semibold">FaithLog</button>
        <span className="text-xs text-muted-foreground">성탄절 테스트</span>
      </header>
      <main className="mx-auto max-w-5xl space-y-8 overflow-x-clip p-4 md:p-6">
        <div>
          <h1 className="text-2xl font-bold">대시보드</h1>
          <p className="text-muted-foreground">눈이 쌓이면 카드 윗부분을 문질러 보세요.</p>
        </div>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          <ChristmasCard snowman><Card>
            <CardHeader><CardTitle>오늘의 체크리스트</CardTitle><CardDescription>12월 25일</CardDescription></CardHeader>
            <CardContent className="space-y-5">
              <div className="flex justify-between text-sm"><span>진행률</span><strong>60% (3/5)</strong></div>
              <div className="h-4 overflow-hidden rounded-full bg-muted"><div className="h-full w-3/5 bg-primary" /></div>
              <Button className="w-full">체크리스트 작성하기</Button>
            </CardContent>
          </Card></ChristmasCard>
          <ChristmasCard><Card>
            <CardHeader><CardTitle>이번 주 진행률</CardTitle><CardDescription>꾸준히 실천해 보세요.</CardDescription></CardHeader>
            <CardContent className="grid grid-cols-7 gap-2">
              {['일', '월', '화', '수', '목', '금', '토'].map((day, index) => <div key={day} className="space-y-2 text-center text-xs">
                {day}<div className={`mt-2 aspect-square rounded-md ${index < 4 ? 'bg-primary/40' : 'bg-muted'}`} />
              </div>)}
            </CardContent>
          </Card></ChristmasCard>
          <ChristmasCard><Card>
            <CardHeader><CardTitle>이번 주 다짐</CardTitle><CardDescription>잊지 말고 실천해보세요.</CardDescription></CardHeader>
            <CardContent className="space-y-4"><p className="rounded-lg bg-muted p-4 text-sm">감사하는 마음으로 하루를 보내기</p><Button variant="outline" className="w-full">다짐/평가 보러가기</Button></CardContent>
          </Card></ChristmasCard>
        </div>
      </main>
    </div>
  </ChristmasEffects>
}
