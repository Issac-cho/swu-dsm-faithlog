# 서비스 점검 모드 운영 절차

점검 이력 자동 기록과 사용 분석 제외는 `maintenance_analytics_setup.md`를 따른다. 실제 DB 모드 전환 시각을 기록하며, 안내용 시작·종료 예정 시각과는 별개다. 기존 점검 SQL 이후 `supabase/add_maintenance_analytics.sql` 적용이 필요하다.

두 테스트 계정 자동 검증: `maintenance_test_setup.md`의 최초 설정 후 verify 단계에서 `npm run test:maintenance`를 실행한다. 실제 운영 실행 전 로컬 가짜 환경 검증과 운영 검증의 구별, 복원 절차를 확인한다.

2026-12-12 배포 수정: locked에서 서버 클라이언트가 cookies() 전에 점검 오류를 던져 Next.js 빌드의 사전 렌더링이 실패하는 문제를 수정했다. 공통 서버 클라이언트에서 먼저 connection()으로 요청 시점 경계를 설정한다. locked 환경 프로덕션 빌드와 회귀 테스트 135개를 통과했다. 런타임 점검 차단은 유지하며, 빌드를 위해 점검 모드를 off로 바꿀 필요가 없다.

구현일: 2026-12-11. 운영 Supabase에는 아직 적용하지 않았다. PRD: `서비스_점검_모드_PRD.md`.

## 최초 설치 (정상 운영 중, off)

1. SQL Editor에서 `supabase/add_maintenance_mode.sql`을 DB 소유자로 실행한다. 기존 데이터 삭제·RLS 완화·점검 활성화는 하지 않는다.
2. 아래 확인 SQL에서 누락이 **0행**인지 확인한다. 새 public 테이블을 추가한 뒤에도 `SELECT public.install_maintenance_guards();`를 실행하고 다시 확인한다. DDL 이벤트 트리거는 설치하지 않는다.
3. 앱을 배포한다. 서버 설정은 미설정이면 `off`다. 처음 SQL 도입 전에는 없는 RPC 오류에 한해 off를 허용하지만, `verify`에는 SQL 설치가 반드시 필요하다.

```sql
SELECT n.nspname, c.relname
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname NOT IN ('maintenance_state','maintenance_test_accounts')
AND NOT EXISTS (
  SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid
  AND t.tgname='maintenance_write_guard' AND t.tgenabled='O'
);
SELECT public.maintenance_access(); -- mode=off 확인. 다른 운영자 명단을 반환하지 않음
```

## verify 테스트 계정 2개 등록 (기존 설치도 재적용 필요)

업데이트된 `supabase/add_maintenance_mode.sql` **전체를 다시 실행**한다. 기존 모드·등록 목록·앱 데이터는 유지한다. 이 작업이 끝나야 새 테스트 계정 진입/저장이 가능하다. 운영자 계정은 기존대로 동작한다.

테스트 계정은 일반 가입 절차로 생성하고 테스트 공동체에 관리자 1명·일반회원 1명으로 소속시킨다. **system_operators에 추가하지 않는다.** Supabase Authentication → Users의 User UID를 확인한 뒤 아래 두 자리 표시자를 실제 UUID로 바꾸고 SQL Editor에서 DB 소유자로 실행한다.

```sql
BEGIN;
INSERT INTO public.maintenance_test_accounts(slot,user_id) VALUES
  (1,'관리자_테스트_계정_UUID'::uuid),
  (2,'일반회원_테스트_계정_UUID'::uuid)
ON CONFLICT(slot) DO UPDATE SET user_id=excluded.user_id;
COMMIT;
```

- 슬롯은 1·2만 존재할 수 있고 서로 다른 기존 사용자 ID만 등록 가능하다. 목록은 DB 소유자만 조회·수정할 수 있고 앱/API/서비스 역할에는 관리 권한이 없다.
- 이 목록은 점검 진입·쓰기 가드만 통과시킨다. 기존 관리자·일반회원 역할, 소속 범위, RLS와 개별 RPC 권한 검사는 유지한다. 이메일·사용자 메타데이터·요청 헤더로 등록을 대신할 수 없다.
- `locked`에서는 등록 계정도 차단한다. `verify`에서는 현재 등록 상태와 Auth 계정 유효성을 검사한다. 차단·삭제·목록 제외 계정은 이후 요청/쓰기에서 거절한다. 자동 예약 작업은 계속 중지한다.
- `verify` 안내 화면의 ‘운영자·테스트 계정 로그인’으로 로그인한다. 테스트 공동체에서도 실제 데이터가 변경된다.
- 등록 해제: `DELETE FROM public.maintenance_test_accounts WHERE slot IN (1,2);`를 DB 소유자로 실행한다. 별도 Vercel 환경 변수는 필요 없다.

## 서버 환경 변수

Vercel 환경 변수 변경 후 새 배포가 필요하다. `NEXT_PUBLIC_` 접두사를 붙이지 않는다. Production/Preview 설정을 구별한다.

```text
MAINTENANCE_MODE=off
MAINTENANCE_MESSAGE=더 안정적인 서비스를 위해 점검하고 있어요.
MAINTENANCE_START_AT=2026-12-12T01:00:00+09:00
MAINTENANCE_END_AT=2026-12-12T04:00:00+09:00
```

시각은 예시이며 예약 실행을 뜻하지 않는다. 시간대가 없는/잘못된 시각은 표시하지 않는다. 종료 예정 시각이 지나도 자동 해제하지 않는다. 모드는 `off`, `locked`, `verify`만 지원하며 빈 문자열을 포함한 잘못된 값은 `locked`로 처리한다.

공개 `/api/maintenance`는 DB/Auth 없이 모드·안내 문구·예정 시각만 반환한다. DB 상태나 실제 서비스 준비 완료를 보증하는 health check가 아니다. `/maintenance`는 DB 없이 503·Retry-After:300·no-store 안내를 제공한다.

## 실제 점검 순서

### 1. 공지 → 동결 → 백업

1. 이용자에게 중단 시간을 공지하고 외부 예약 작업·수동 데이터 변경도 중지한다. **Supabase Pause project는 하지 않는다.**
2. SQL Editor에서 아래 SQL을 실행한다. 완료까지 이미 앱 데이터에 쓰고 있던 트랜잭션을 기다린다. 대기 중 취소/타임아웃이면 동결 성공으로 간주하지 않는다. 긴 트랜잭션은 별도 조사한다.

```sql
SET statement_timeout='60s';
SELECT public.set_maintenance_mode('locked');
SELECT public.maintenance_access(); -- mode=locked
```

3. `MAINTENANCE_MODE=locked`로 배포한다. 전환 중 서버/DB 모드가 다르면 진입과 신규 작업은 차단된다. 이전 배포·이미 시작된 외부 푸시 요청은 소급 취소되지 않는다.
4. 일반 계정·기존 탭·직접 앱 링크가 안내로 이동하는지, 저장 API가 503인지, 인증된 네 Cron이 `{skipped:true,reason:"maintenance"}`를 반환하는지 확인한다. Cron 무인증 요청은 여전히 401이다.
5. 활성 발송/서버 요청이 끝났는지 로그를 확인하고 최소 기존 작업 실행 시간(현재 Cron 최대 60초) 이상 배수 시간을 둔다. DB 전환 락만으로 이미 외부 서비스에 전달된 푸시까지 기다리는 것은 아니다.
6. 백업·업그레이드를 별도 절차로 실행한다. 이 기능은 백업·업그레이드를 실행하지 않는다.

### 2. 운영자 검증

1. Auth/DB 복구 후 앱을 `MAINTENANCE_MODE=verify`로 배포한다. DB가 locked인 동안 앱은 계속 차단된다.
2. SQL Editor에서 `SELECT public.set_maintenance_mode('verify');`를 실행한다. 공개 상태 API와 DB의 mode를 각각 확인한다.
3. `/maintenance` → **운영자·테스트 계정 로그인**으로 진입한다. 시스템 운영자 또는 지정된 테스트 계정 2개만 들어갈 수 있다. 현재 DB 등록과 Auth 사용자·차단 상태를 서버/DB에서 확인한다. 다른 관리자/부관리자/일반 계정은 차단한다. 자격 없는 계정은 로컬 인증 쿠키를 삭제하며 기기 연결을 변경하지 않는다.
4. 운영자는 기존 권한 범위 안에서 체크·메모·달란트·조회·공지 읽음·본인 기기 테스트 등을 확인한다. 상단 점검 배너가 보인다. **실제 운영 데이터에 반영**되므로 테스트 계정/항목과 원복 방법을 먼저 정한다.
5. 자동 Cron·오류 수집/복구 기록은 verify에서도 중지된다. 본인 기기 테스트 등 서비스 역할 쓰기는 현재 검증 자격 확인 후 서버가 붙인 전용 헤더가 있어야 허용된다. 기존 헤더 이름 `x-maintenance-operator`는 유지하되 운영자 또는 지정 테스트 계정의 검증된 ID만 전달한다. 일반 JWT의 동일 헤더는 무시된다. 개별 기능의 운영자 전용 검사·기존 RLS는 그대로 적용된다.
6. 검증 종료 버튼은 로컬 인증 쿠키를 지우고 점검 안내로 이동한다. 기능 이상이면 DB locked → 서버 locked로 돌아가 조사한다.

### 3. 서비스 재개

1. 테스트 데이터를 정리하고 검증 결과를 확인한다.
2. 서버를 `MAINTENANCE_MODE=off`로 배포한다. DB는 verify 상태이므로 모드 불일치 동안 새 요청은 차단된다.
3. SQL Editor에서 `SELECT public.set_maintenance_mode('off');`를 실행한다. 이전 배포가 트래픽을 받지 않는지 확인한다.
4. 일반 사용자 로그인·체크 저장·랭킹·알림 설정·Cron 재개를 확인하고 완료 소식을 공지한다. 사용자는 ‘다시 확인’으로 앱에 돌아갈 수 있다.

## 통제 범위와 한계

- middleware는 페이지/API/직접 Server Action POST를 통제한다. 서버 Supabase 팩토리에서도 재검증하고 public 일반/분할 테이블의 INSERT/UPDATE/DELETE/TRUNCATE 트리거가 직접 REST·SECURITY DEFINER RPC·서비스 역할의 쓰기를 막는다. 외부 Cron의 SQL 쓰기도 트리거 대상이다.
- 모드 전환 함수·제어 테이블·테스트 계정 목록·가드 설치 함수는 일반/서비스 API 역할에 권한이 없다. SQL Editor의 DB 소유자가 관리한다. 두 제어 테이블은 앱 쓰기 가드 대상에서 제외하되 테이블 접근 자체를 차단한다. 관리자가 트리거를 끄거나 복제를 우회하면 이 보호는 성립하지 않는다.
- 보호 대상은 설치 당시 public 앱 테이블이다. 새 테이블/새 스키마/외부 데이터 연동을 추가하면 가드를 재검토해야 한다. Auth 내부·Storage·플랫폼 작업까지 DB 전체를 물리적으로 읽기 전용으로 만들지 않는다. SQL Editor의 동시 수동 변경도 운영 절차로 멈춘다.
- 앱 레이아웃의 클라이언트는 보이는 탭에서 30초마다, 포커스 복귀·경로 변경 시 상태를 확인해 점검 안내로 이동한다. 서버/DB 차단은 이 폴링을 기다리지 않는다. 이전 배포에서 이미 열린 앱에는 새 폴링 코드가 없을 수 있지만 DB 가드는 적용된다.
- 다운로드된 화면·PWA 캐시·이미 전달한 푸시는 소급 삭제하지 않는다. 기존 SW는 fetch 응답을 캐싱하지 않으며 푸시 링크는 서버 진입 차단을 통과한다. Vercel/도메인 자체 장애 중 안내는 보장하지 않는다.
- DB/Auth 오류·서버/DB 모드 불일치 시 운영자도 우회하지 못한다. 공개 상태 API가 off인데 계속 안내가 나오면 DB mode/스키마 캐시·연결·배포 설정을 운영자가 확인한다. 자동 재개·관리자 토글·외부 점검 페이지는 이번 범위 밖이다.

## 로컬 검증 기록

2026-12-11, Windows/PowerShell, Node/Next 16.3.4, 격리 PostgreSQL 17, 운영 DB 쓰기·배포·실제 푸시 없음.

- `node --test --test-reporter=dot tests/*.test.cjs`: 기존 회귀 포함 127개 통과.
- `npx tsc --noEmit`: 통과.
- 변경 범위 ESLint: 통과. 기존 middleware 파일명은 Next 16에서 deprecated 경고가 있으나 동작/빌드는 지원한다.
- `npm run build`: 통과. 최초 제한 환경의 Google Fonts 다운로드 실패 후 네트워크 허용 환경에서 재실행했다.
- 격리 DB에 `psql ... -f tests/maintenance.sql`: 마이그레이션 두 번 적용, locked 직접 DML/TRUNCATE·SECURITY DEFINER·서비스 역할 차단, verify 일반 계정/위조 헤더/차단 운영자 차단, 운영자 허용·기존 RLS 보존·off 복구 통과.
- `tests/maintenance-concurrency.ps1`: 진행 중 쓰기 트랜잭션 완료를 기다린 뒤 locked로 전환, 후속 쓰기 거절 통과.
- `node tests/maintenance-http.cjs`: 로컬 프로덕션 빌드의 locked 안내 503/no-store/Retry-After, 페이지/POST/Server Action 차단, 네 Cron 인증·생략, DB 독립 공개 상태 API 확인 통과.
- 운영 환경의 SQL 적용 여부·모든 실제 테이블 가드 설치 여부·실제 운영자 로그인/모바일 PWA 수동 검수는 배포 시 확인해야 한다. 로컬 단위 테스트의 로그인/자격 검증은 가짜 계정을 사용했다.

테스트 계정 추가 검증: 전체 Node 테스트 130개 통과. 격리 PostgreSQL 17에서 관리자·일반회원 2개 허용, 제3 슬롯 거절, 재설치 시 목록 보존, locked 차단, 회원의 관리자 RPC 거절·기존 RLS 유지, 목록 관리 권한 차단, 차단/삭제/등록 해제 후 쓰기 거절을 확인했다. 운영 테스트 계정 생성·실제 UID 등록·운영 SQL 실행은 수행하지 않았다.
