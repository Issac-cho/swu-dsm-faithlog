# 공동체 폐쇄 설치·운영

2026-12-15. 로컬 구현이며 운영 DB 적용·활성화·푸시는 수행하지 않았다. 건대연합을 포함한 실제 공동체에 예약/취소/삭제를 실행하지 않았다.

## 제공 동작

- 관리자(admin)와 운영자만 예약/취소. 부관리자·회원은 권한 없음. 멤버가 남아 있어도 예약 가능.
- DB 시각으로168시간 유예. 예정 시각 전 취소 가능. 취소된 과거 요청을 재전송해 재예약할 수 없음.
- 유예 중 기존 권한의 열람 유지, 공동체 콘텐츠/설정/가입/보상 쓰기 차단. global profile·로그아웃·운영자 문의·본인 탈퇴는 유지.
- 클라이언트의 기존 폼/버튼 제한에 더해 DB 트리거와 restrictive SELECT 정책으로 직접 API와 SECURITY DEFINER 업무 쓰기를 제한. 예정 시각 후 일반 콘텐츠 열람도 차단.
- 예약된 공동체 알림 중단. claim과 발송 직전 상태 재검사. 취소 후 이전 발송 회차를 뒤늦게 보내지 않음. 이미 푸시 사업자가 접수한 메시지는 회수할 수 없음.
- pg_cron5분 주기로 만료 공동체만 삭제. 한 번에 최대5개, 실패는5분 간격·최대5회 자동 시도 후 운영자 수동 재시도 요청.
- 다른 공동체·회원 계정·프로필·기기·공용 공지·개인 문의는 보존. 폐쇄 이력은90일 보관.
- 삭제 지연 시에도 접근 재개/자동 취소 없음. 기존 만료 소속 때문에 다른 유효 소속 또는 가입/생성 화면이 막히지 않도록 admission 적용.

## 적용 순서

1. 운영 스키마/백업·Storage 상태를 확인한다. `supabase/community_closure_preflight.sql`은 조회만 수행한다. 필수 함수가 NULL이거나 예상하지 못한 FK가 있으면 먼저 정리한다. 로컬 fixture는 운영 DB 실물 조사나 복구 가능한 백업을 대신하지 않는다.
2. 기존 기능 SQL이 모두 설치된 상태에서 DB owner로 `supabase/add_community_closures.sql`을 **한 번** 실행한다. 이 파일은 현재 공동체를 예약/삭제하거나 Cron을 활성화하지 않는다. 테이블 생성 및 함수 rename을 포함하므로 전체 파일 재실행용 마이그레이션이 아니다. 실패 시 트랜잭션이 롤백되며 오류 원인을 확인한 뒤 다시 실행한다. 성공 여부가 불명확하면 private 테이블/함수 설치 여부부터 확인한다.
3. 앱을 `COMMUNITY_CLOSURE_ENABLED=false` 또는 미설정으로 배포한다. 기본값은 OFF다. SQL이 없더라도 OFF 상태에서 기존 화면과 알림 발송은 유지하도록 했다. SQL 적용 후 기존 화면/체크/알림을 회귀 확인한다.
4. Supabase에서 기존 pg_cron 확장이 준비되었는지 확인한다. `supabase/enable_community_closure_worker.sql`을 실행해 `faithlog-community-closures` 작업을 설치한다. Vercel의 기존 일일 Cron에 의존하거나 유료 외부 API를 추가하지 않는다.
5. 아래 조회로 job과 첫 정상 실행을 확인한다. 이 단계에서 임의 공동체를 폐쇄하지 않는다.

```sql
SELECT jobname, schedule, active
FROM cron.job WHERE jobname='faithlog-community-closures';

SELECT r.status, r.start_time, r.end_time
FROM cron.job_run_details r JOIN cron.job j USING(jobid)
WHERE j.jobname='faithlog-community-closures'
ORDER BY r.start_time DESC LIMIT 5;

SELECT ready FROM public.community_closure_runtime WHERE id;
```

6. Vercel 서버 환경변수 `COMMUNITY_CLOSURE_ENABLED=true`를 설정하고 다시 배포한다. NEXT_PUBLIC 접두사는 붙이지 않는다. 별도 키/비밀번호는 추가하지 않는다.
7. 스테이징의 폐쇄 검증 전용 공동체로 실제 예약·취소·쓰기 차단을 확인한다. 기존 Test 공동체나 운영 공동체를 자동 삭제 리허설 대상으로 삼지 않는다. 실제 삭제 전에는 담당자가 이름·ID·구성원 수·기록 대상을 확인해야 한다.

DB의 worker readiness는 ready 값뿐 아니라 실제 활성5분 Cron의 이름/명령을 확인한다. 작업이 준비되지 않으면 예약 버튼이 막힌다. Supabase PostgreSQL의 실제 점검 상태가 off가 아니면 삭제 배치는 건너뛴다. 앱/DB 점검 모드는 기존 운영 절차대로 함께 관리한다.

## 사용 위치

- 관리자: 관리자 페이지 → 공동체 설정 → 공동체 폐쇄. 부관리자는 메뉴 없음.
- 운영자: 개별 공동체 관리 → 공동체 설정 → 공동체 폐쇄. 운영자 홈 하단에 폐쇄 작업·실패 상태·재시도 표시.
- 구성원: 폐쇄 배너와 읽기 전용 상태. `/app/community/closure`에서 자기 소속 공동체 상태와 탈퇴 경로 확인.
- 이름이 같은 공동체를 구분할 수 있게 확인 화면과 운영자 목록에 UUID를 표시한다. 이름 중복 허용 정책은 바꾸지 않았다.

## 데이터와 제한

스코프 판정은 community_id와 실제 단일 열 FK를 따라 자식 테이블까지 조회한다. 범위 내 테이블에 복합 FK가 발견되면 설치를 중단하여 검토 없이 누락하지 않는다. 닫힌 공동체가 없는 정상 상태와 아직 만료가 없는 읽기에는 빠른 경로를 둔다. 미래 기능 테이블을 추가하면 `SELECT public.install_community_closure_guards();`와 기존 maintenance guard 설치를 다시 실행하고 테스트를 확장해야 한다. 앱은30초마다 작은 상태 응답만 조회하며 실제 상태/소속이 바뀔 때만 화면을 새로 요청한다. 상태 조회 실패로 읽기 전용을 해제하지 않는다.

현재 앱 소스에서 Storage 업로드 사용 경로는 발견하지 못했다. 공동체 UUID/접두사에 해당하는 Storage 객체가 있으면 **자동으로 지웠다고 보고하지 않고 실패 상태로 중단**한다. 외부 파일 정리 기능을 구현한 것은 아니다. 운영 설치 전 모든 실제 버킷/명명 규칙을 확인하고 파일이 있다면 별도 재시도 가능한 정리 절차를 마련해야 한다.

원본 communities를 참조하는 비CASCADE FK가 있으면 자동 삭제는 실패로 남긴다. 복합 FK/알 수 없는 외부 참조도 설치 전 검토 대상이다. 직접 community_id를 가지지만 root FK가 없는 테이블은 명시 삭제하며, 정상 자식은 한 트랜잭션의 CASCADE로 정리한다. 실패 시 DB 삭제는 롤백된다. private permit은 요청 설정으로 위조할 수 없고 트랜잭션 범위에서만 사용한다. 전체 TRUNCATE 및 일반 API의 communities 직접 DELETE는 지원하지 않는다.

usage_events는 공동체 ID 없이 계정의 기능 사용을 기록하는 공용 운영 자료다. 해당 사용자의 다른 공동체 활동까지 추측해 지우지 않는다. 공용 오류/개인 문의도 유지하며, 별도 FK/community_id가 있는 공동체별 자료만 범위를 확정해 정리한다. 기존 개인 문의에 저장된 발신자 스냅샷은 문의 이력의 일부로 남는다. 복구 기능은 없지만 인프라 백업의 즉시 소거를 의미하지 않으며, 실제 백업 보관 기간과 복원 후 삭제 이력 재적용 절차는 운영자가 확인해야 한다.

## 중단·롤백

새 예약만 중단하려면 DB owner가 다음 값을 변경한다. 기존 유예의 취소와 기존 만료 작업 처리는 유지된다.

```sql
UPDATE public.community_closure_runtime SET ready=false WHERE id;
```

예약/만료 작업이 남아 있을 때 무작정 기존 코드로 돌아가거나 DB guard를 제거하지 않는다. 취소 가능한 예약은 먼저 관리자/운영자 화면에서 처리하고, 만료/실패 작업은 복구 배포 또는 재시도로 완료한다. 기존 콘텐츠의 영구 삭제는 코드 롤백으로 복구되지 않는다. 이력 확인 없이 worker를 꺼 버리는 방법은 피한다. 앱 flag를 OFF로만 돌려도 DB 차단은 유지된다.

## 로컬 검증 기록

- Windows, PostgreSQL17 로컬 전용 cluster `.maintenance-results/closure-pg`, 포트55485. 합성 사용자/공동체만 사용. Supabase 운영 연결·키를 테스트에 사용하지 않음.
- `tests/community-closures-bootstrap.sql`: 최소 기능 테이블·실제 새 마이그레이션·기존 점검 guard를 설치하는 폐기 가능한 fixture. Cron readiness만 fixture 함수로 시뮬레이션하며 실제 pg_cron 실행 검증은 아님.
- `tests/community-closures.sql`: 권한, 이름/확인,168시간, 중복·취소·재예약, 직접/definer 쓰기와 간접 자식 읽기, 알림 취소·과거 회차 생략·공용 발송 유지, 만료 후 새 공동체 생성, 외부 정리 실패·롤백·재시도·다른 공동체/계정 보존을 SQL assertion으로 확인. 각 실행은 마지막에 ROLLBACK.
- `tests/community-closures-concurrency.ps1`: 별도 두 DB 연결에서 저장이 shared fence를 잡은 상태를 확인한 후 예약. 선행 저장 커밋 후 예약 확정, 뒤 저장 거절을 검증.
- `node --test --test-reporter=spec tests/*.test.cjs`: 기존/신규 Node 테스트. 최종 개수·결과는 완료 기록 참조.
- TypeScript/ESLint/Next 프로덕션 빌드 확인. 첫 sandbox 빌드는 기존 Google Fonts 다운로드 제한으로 실패했고, 네트워크 허용 후 정상 컴파일/빌드를 확인했다. 기존 middleware→proxy 사용 중단 예고는 이 기능과 별개다.
- `node scripts/closure-preview.cjs`: 실제 Controls/Button/Input의 SSR과 빌드 CSS를 쓰는 정적 시각 fixture. 합성 데이터만 표시하고 DB/실행 액션/하이드레이션이 없다. 예약·예약됨·회원·실패·미준비 상태를 보기 위한 것이며 실제 앱의 인증/행동 E2E가 아니다.
- 정적 브라우저에서 요청390/320 viewport에 대해 실제 DOM 측정은325/267px로 관찰됐다(브라우저 배율 영향). 두 조건에서 문서 가로 넘침은 없었다. 실기기320/390/PWA·키보드 검증 완료로 간주하지 않는다.

![합성 예약 화면](docs/community-closures/reservation-mobile.jpg)

운영 DB의 전체 스키마·최신 모든 트리거 조합·실제 Cron·설치 PWA에서의 E2E는 별도 출시 전 확인 사항이다. 이번 실행 결과와 구현만으로 운영 적용 완료라고 판단하지 않는다.

## 완료 기록 — 2026-12-15

- 전체 Node 테스트 148개 통과, 실패 0개. 로그: `.maintenance-results/closure-node-tests.log`.
- 로컬 PostgreSQL `closure_release`의 SQL assertion 39개 통과 및 전체 ROLLBACK. 마이그레이션 설치와 읽기 전용 preflight 통과. 로그: `.maintenance-results/closure-bootstrap.log`, `closure-sql-tests.log`, `closure-preflight.log`.
- 별도 연결을 사용하는 동시성 테스트 통과: 기존 저장 종료를 기다린 뒤 예약하고, 예약 뒤 저장을 차단했다.
- TypeScript, 변경 코드 ESLint, Next 프로덕션 빌드 및 `git diff --check` 통과. 빌드에 신규 상태 API와 폐쇄 관리 경로가 포함됨.
- 서로 다른 공동체의 직접 scope FK가 잘못 연결되어 있으면 삭제를 중단하고 실패 이력으로 남기는 검증도 통과했다. 살아 있는 다른 공동체의 데이터를 자동 수정하지 않는다.
- 운영 DB 변경·배포·실제 공동체 폐쇄는 하지 않았다. 건대연합 두 공동체도 삭제하지 않았다. 실제 pg_cron 실행, 전체 운영 스키마 대조, 인증을 포함한 앱 E2E와 설치 PWA는 출시 전 검증 대상이다.
