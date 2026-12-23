export default function ReauthenticationNotice() {
  return <div role="status" className="space-y-2 rounded-md border p-3 text-sm">
    <p>이 화면을 열어둔 채 별도 탭에서 로그인해주세요. 작성 중인 내용은 현재 화면에 유지됩니다.</p>
    <a href="/login" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline">별도 탭에서 로그인</a>
    <p>로그인 후 이 화면으로 돌아와 목록에서 처리 상태를 확인해주세요. 저장·삭제는 자동으로 다시 실행하지 않습니다.</p>
  </div>
}
