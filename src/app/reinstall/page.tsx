import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button'

export default function ReinstallGuidePage() {
  return <main className="flex min-h-dvh items-center justify-center bg-muted/40 p-4">
    <article className="w-full max-w-xl space-y-6 rounded-xl border bg-card p-5 text-card-foreground sm:p-6">
      <header className="space-y-2">
        <p className="text-sm font-medium text-primary">기존 사용자 안내</p>
        <h1 className="text-2xl font-bold">FaithLog 이름으로 다시 설치하기</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">기존 앱도 계속 이용할 수 있어요. 앱을 완전히 닫고 다시 열어도 홈 화면에 예전 이름이 남아 있다면 아래 순서로 새 이름을 적용해주세요.</p>
      </header>
      <ol className="list-decimal space-y-4 pl-5 text-sm leading-relaxed">
        <li><strong>입력 저장·로그인 정보 확인</strong><p>저장 중인 입력을 마무리하고 로그인 이메일·비밀번호를 확인해주세요.</p></li>
        <li><strong>기존 앱 제거</strong><p>홈 화면 아이콘을 길게 눌러 제거해주세요. 기기에 따라 ‘홈 화면에서 제거’ 또는 ‘앱 삭제/제거’로 표시돼요. FaithLog의 회원 탈퇴 기능은 누르지 마세요.</p></li>
        <li><strong>같은 주소에서 다시 설치</strong>
          <p>브라우저로 <span className="break-all">swu-dsm-faithlog.vercel.app</span>에 접속해주세요.</p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>아이폰: Safari → 공유 → 홈 화면에 추가</li>
            <li>Android Chrome: 메뉴(⋮) → 앱 설치 또는 홈 화면에 추가</li>
            <li>삼성 인터넷: 메뉴 → 현재 페이지 추가 → 앱 설치 또는 홈 화면</li>
          </ul>
          <p className="mt-2">추가 화면에서 이름을 입력할 수 있다면 FaithLog로 입력해주세요.</p>
        </li>
        <li><strong>로그인·알림 확인</strong><p>다시 로그인한 뒤 내 정보 → 알림 설정에서 현재 기기 등록·권한과 테스트 알림을 확인해주세요.</p></li>
      </ol>
      <p className="rounded-lg bg-muted p-4 text-sm leading-relaxed">계정·공동체와 서버에 저장된 기록은 유지돼요. 아직 저장되지 않은 입력이나 기기 내부 설정은 재설치 시 사라질 수 있어요.</p>
      <Link href="/app/dashboard" className={buttonVariants({ className: 'min-h-11 w-full' })}>앱으로 돌아가기</Link>
    </article>
  </main>
}
