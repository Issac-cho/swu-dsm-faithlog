# contactPosts 장애 분석·수정 보고서

## A. 장애 분석 결과

### 확인된 사실과 수정한 결함

1. `contactPosts`는 공지 목록 **조회** Server Action이다. 저장은 `savePost`, 삭제는 `deleteDraft`, 문의 전송은 `submitInquiry`다. 기존 공통 계층 이름이 ‘저장·삭제’여서 조회까지 변경 요청으로 읽히는 문제가 있어 ‘서버 작업’으로 수정했다.
2. `contactPosts`의 기존 흐름은 `createClient → getUser → [운영자 권한 조회] → operator_posts SELECT`다. `getUser` 오류이면 게시글 SELECT 전에 반환한다. 요청서의 `_useSession → _getUser → getUser` 스택과 일치하는 경로다. 당시 서버 청크의 소스맵이 없어 축약 함수의 정확한 파일·행 대응은 확인하지 못했다.
3. 설치된 SDK의 `AuthSessionMissingError` 생성자는 `status=400`, `code=undefined`다. 세션 쿠키가 없거나 해석할 수 없는 경우 실제 Auth HTTP 요청 없이 이 객체를 반환할 수 있다. 설치된 SDK를 사용한 로컬 검증에서 네트워크 호출 0회·상태 400을 확인했다. 따라서 기존 로그의 400을 Next.js HTTP 응답 또는 Supabase API의 400 응답으로 단정할 수 없다.
4. 기존 `actionFailure`는 이 오류를 예상 밖 장애로 분류했다. 수정 전 테스트에서 `unexpected` 반환을 재현했고, 수정 후 명시적인 Auth 단계의 세션 없음·만료는 `authentication/warning`이 된다. Auth 429/5xx·알 수 없는 400은 그대로 장애로 남긴다.
5. 설치된 SSR SDK는 `setAll(cookies, headers)`로 갱신 쿠키와 캐시 금지 헤더를 함께 전달한다. 기존 미들웨어는 두 번째 인자를 반영하지 않았고, 응답 재생성 시 이전 setAll의 쿠키도 유지하지 않았다. 캐시 금지 헤더와 앞선 갱신 쿠키를 보존하도록 수정했다. 실제 당시 갱신·캐싱 장애가 발생했는지는 확인되지 않았다.

**12월 17일의 세 요청이 실제로 왜 세션을 잃었는지는 미확정이다.** 현재 확인된 것은 재현 가능한 분류 결함과 쿠키 어댑터 보완점이다. 토큰 갱신 충돌을 근본 원인으로 확정하지 않는다.

### 환경·세션 경로 조사

| 항목 | 로컬 확인 결과 |
| --- | --- |
| 설치 버전 | Next.js 16.3.4, @supabase/ssr 0.12.5, @supabase/supabase-js 및 auth-js 2.115.0 |
| 서버 클라이언트 | 매 `createClient()` 호출마다 생성. 요청의 `cookies()` 사용. 사용자 세션을 담는 서버 전역 singleton 없음 |
| 브라우저 클라이언트 | SSR SDK의 기본 브라우저 singleton 사용. 브라우저 자동 갱신 활성화 |
| 미들웨어 | 요청 쿠키를 읽고 `readAuthUser/getUser`로 검증. 갱신 쿠키를 요청·응답에 모두 반영 |
| 서버 쿠키 쓰기 | Server Action/Route에서는 쓰기 가능. Server Component의 쓰기 실패는 기존 공식 어댑터 패턴대로 무시하며 미들웨어 갱신에 의존 |
| 인증 검증 | 서버 권한 판단에 검증되지 않은 `getSession` 사용자 값을 도입하지 않음 |
| 추가 인증 조회 | 공지 작업 자체는 Action당 getUser 1회. 미들웨어는 별도 단계이며 점검 verify 모드의 검증 호출은 유지 |
| PWA | sw.js는 앱 요청을 가로채지 않음. SDK에 visibilitychange 기반 갱신 동작이 있음. 신규 강제 갱신·폴링·요청 자동 재실행 없음 |

Refresh Token 재사용 허용 구간은 SSR 등 정상적인 중복 사용을 고려한 정책이다. 동시 갱신이 있다는 사실만으로 충돌을 의미하지 않는다. 운영의 reuse interval·세션 제한·실제 Auth 서버 버전·PostgREST 버전·쿠키 수신 여부는 로컬 코드만으로 확인하지 못했다.

### 배제·미확정·영향 범위

- **코드로 구분한 사항:** `contactPosts`는 DB 변경 함수가 아니다. 해당 getUser 실패 분기라면 게시글 DB 조회·저장은 시작되지 않는다. 본문 입력 검증 실패나 게시글 저장 후 실패와 다른 경로다.
- **미확정:** 3건의 동일 사용자 여부, 실제 오류 클래스, 갱신 API 실패, 미들웨어/브라우저 동시 갱신 충돌, 오래된 쿠키, PWA 사용 여부, CDN 캐시 개입 여부.
- 제공된 token 로그인 사용자 A와 password 로그인 사용자 B는 다르다. 두 이벤트를 하나의 복구 과정으로 해석하지 않았다. 로그인 info 이벤트만으로 갱신 쿠키 반영을 증명할 수 없다.
- 정확한 영향 계정·사용자 수는 산정할 수 없다. 공지 목록 조회 실패로 보이며, 실제 운영 DB의 변경 유무는 조사하지 않았다. 기존 대시보드 오류는 사용자 요청에 따라 제외했다.

## B. 기존 및 수정 후 호출 흐름

기존: 공지 목록 클라이언트/Server Component → contactPosts → 요청별 클라이언트 → getUser → 오류를 일반 장애로 기록 → 저장 결과 미확인 안내.

수정: 입력 검증 → 공지 작업 공통 처리 → 쿠키 존재 여부만 관측 → 요청별 클라이언트 → 검증된 getUser → [권한/RLS] → DB 조회 또는 RPC → [캐시 갱신] → 결과 반환. 각 실패 단계에서 기존 공통 수집기로 기록한다.

새 진단 필드:

| 필드 | 의미·제약 |
| --- | --- |
| reference | 기존 문의 번호를 실패 상관관계 식별자로 재사용. 신규 requestId를 중복 생성하지 않음 |
| operation | contactPosts/savePost/deleteDraft 등 실제 Action 이름 |
| errorName | 허용 목록에 있는 기술적 오류 클래스만 보존 |
| status | 오류 객체의 원래 상태. Server Action의 HTTP 응답 상태를 지어내지 않음 |
| category | 사용자에게 반환한 구조화된 오류 코드와 같은 분류 |
| context.intent/stage | 조회/변경과 client.create, auth.getUser, authorization, db.read, db.mutation, cache.revalidate 구분 |
| context.errorSource/statusOrigin | Auth/DB/앱 단계, SDK 로컬·Auth API·미확인 상태 출처 구분. AuthApiError만 upstream으로 식별 |
| context.hasSessionCookie | 기본 Supabase 세션 쿠키 조각의 비어 있지 않은 값 존재 여부만 관측. 이름·값·유효성은 저장하지 않음 |
| context.mutationAttempted/mutationOutcome | 해당 업무 DB 변경의 시작 전 / 결과 미확인 / 성공 응답 확인. DB 요청을 시작한 뒤 결과를 잃으면 unknown 유지 |
| context.requiresReauthentication/retryPolicy | 재인증 필요 / 수동 조회 / 상태 확인 지침. 자동 재시도 허가를 의미하지 않음 |

비밀번호·토큰·쿠키·Authorization·본문·이메일·사용자 ID는 새 진단에 넣지 않는다. 별도 사용자 추적 식별자는 추가하지 않았다. 따라서 과거 3건의 사용자 동일성은 여전히 이 기록으로 판정할 수 없다.

인증 실패는 업무 DB 호출을 중단한다. 일반 DB 오류를 세션 만료로 바꾸지 않는다. 기존 RPC의 운영자 권한 검사·RLS를 유지한다. DB 성공 후 캐시 갱신 실패에는 ‘저장은 완료되었지만 화면 갱신에 실패했습니다’를 반환해 저장 결과 불확실과 구분한다.

재인증은 현재 편집 화면의 입력을 유지한 채 별도 탭 `/login`에서 진행한다. 사용자가 원래 화면으로 돌아와 상태를 확인하고 명시적으로 다시 요청한다. 자동 이동·새로고침·재전송·서버 임시저장은 없다. 원래 탭을 닫거나 새로고침하면 메모리의 입력은 소실된다.

기존 공지 UUID 기반 upsert와 문의 UUID 기반 중복 방지를 유지했다. 같은 탭의 저장/삭제·문의 전송에는 동기적인 ref 잠금을 추가해 렌더 이전 연속 클릭도 차단했다. DB 생성 모델이나 전역 멱등성 체계는 추가하지 않았다.

## C. 변경 내역

| 파일 | 변경 이유 |
| --- | --- |
| src/lib/contact-action.ts | 공지 작업의 인증·실패 단계·변경 결과 추적을 한 경로로 처리 |
| src/app/app/contact/actions.ts | 실제 작업별 read/write 구분, 검증된 사용자 확인과 DB/캐시 단계 연결 |
| src/lib/action-errors.ts | Auth 단계에서만 정상적인 세션 오류를 로그인 경고로 분류. 조회·저장 후 캐시 오류의 안내 수정 |
| src/lib/server-errors.ts, error-record.ts | 허용한 오류 이름과 정형화된 context 추가. 기존 수집·문의 번호 재사용 |
| src/app/app/operator/analytics/ErrorLogPanel.tsx | 실패 단계·처리 결과·SDK 상태 의미와 새 정제 진단 표시 |
| src/utils/supabase/middleware.ts | SDK 캐시 금지 헤더 및 여러 setAll에 걸친 쿠키 보존 |
| src/components/ReauthenticationNotice.tsx | 원래 탭을 유지하는 로그인 경로와 수동 복구 안내 |
| src/app/app/contact/ContactBoard.tsx, page.tsx | 초기/추가 조회·문의 전송의 재인증 안내, 입력·요청 UUID 유지 및 중복 제출 차단 |
| src/app/app/operator/contact/ContactManager.tsx | 조회·편집·삭제 오류 안내, 편집 내용 유지와 저장/삭제 동시 제출 차단 |
| tests/contact-auth.test.cjs | 수정 전 재현, SDK·모의 Auth·쿠키 전달·실패 단계·동시성 회귀 검사 |
| tests/contact-auth.browser.cjs | 실제 공지 UI와 모의 Actions를 연결한 격리 브라우저 검증 |
| tests/operator-contact.test.cjs, operator-contact.sql, error-log-panel.test.cjs | 새 인증 경계 반영, 입력 유지·UUID upsert·반복 삭제·권한 및 운영자 진단 표시 회귀 검증 |

새 의존성·환경 변수·DB 마이그레이션은 없다. 기존 app_errors.record JSON에 선택적 필드를 추가한다. 관련 없는 진행 중 변경은 수정하거나 배포하지 않는다.

## D. 재현 방법

1. 설치된 SDK의 `new AuthSessionMissingError()`를 getUser 결과로 반환하는 공지 Action 테스트를 실행한다.
2. 수정 전에는 `unexpected`를 반환해 authentication 기대값 검사가 실패했다.
3. 수정 후에는 `authentication/warning`, `auth.getUser`, `statusOrigin=sdk`, `mutationOutcome=not_started`로 기록되고 업무 DB 호출은 0회다.
4. 실제 설치된 SSR SDK에 빈/해석 불가능한 쿠키와 네트워크 차단 함수를 제공해 로컬 생성 400을 재현했다. 외부 HTTP 호출은 0회였다.
5. 모의 HTTP 응답으로 만료 세션의 refresh token 갱신 → getUser를 검증한다. 회전 쿠키와 no-store 헤더가 기록되며 token/user 요청은 각 1회다. 실제 Supabase Auth 서버와의 통합 검증은 아니다.
6. 실제 NextRequest/NextResponse에 SDK 쿠키 콜백을 두 번 호출해 요청·응답의 새 쿠키와 앞선 조각, Cache-Control/Expires를 검증한다.

## E. 테스트 결과

- `node --test tests/*.test.cjs`: 최종 157개 성공, 실패 0개.
- `node --test tests/contact-auth.test.cjs tests/maintenance.test.cjs`: 20개 성공, 실패 0개.
- 로컬 격리 PostgreSQL 17에 `psql -v ON_ERROR_STOP=1 -f tests/operator-contact.sql`: 성공. RLS·일반 회원 쓰기 거절·동일 UUID 공지 upsert·문의 중복 방지·반복 삭제를 검증하고 테스트 트랜잭션은 롤백했다. 운영 DB에 접속하지 않았다.
- `node node_modules/typescript/bin/tsc --noEmit`: 성공. 변경한 TS/TSX/CJS 파일의 ESLint 성공.
- `npx next build --webpack`: 성공. 기존 middleware 파일명 폐기 예정 경고가 있으며 이번에는 이름 변경을 하지 않았다.
- `node tests/contact-auth.browser.cjs`: 격리 Chromium 성공. 실제 공지 관리/문의 컴포넌트에 **모의 Server Actions**를 연결해 입력 유지, 별도 탭 로그인과 원래 탭 복귀, 로그인 후 자동 재실행 없음, 연속 클릭 차단, 명시적인 저장/삭제 재시도, 문의 UUID 유지를 확인했다. Tailwind 빌드 없이 Dialog 레이어용 최소 CSS를 사용하는 fixture이므로 디자인 실기기 검증으로 보지 않는다.
- 실제 Supabase 프로젝트의 Auth/API 통합, 실기기 iOS/Android PWA의 장시간 백그라운드·OS 프로세스 종료·다중 기기 갱신은 미수행이다. SDK 모의 HTTP와 Chromium 모의 Actions를 해당 검증으로 간주하지 않는다.

## F. 남은 위험과 운영 확인

운영 로그 접근 연결이 없어 실제 3건의 근본 원인과 갱신 동시성은 판정하지 못했다. 다음 자료가 필요하다.

1. Supabase Logs에서 **UTC 2026-12-17 09:29:40~09:30:40 / KST 18:29:40~18:30:40**의 `/auth/v1/token?grant_type=refresh_token`, `/auth/v1/user` 정상·실패 요청을 함께 조회한다. 필요하면 전후 수 분으로 확장한다.
2. 발생 시각, 경로, Auth 오류 코드/오류 클래스, 상태, request ID 등 안전한 필드를 수집한다. 토큰·쿠키·Authorization·본문은 공유하지 않는다.
3. 같은 시각의 `/rest/v1/operator_posts` 요청 유무와 앱 문의 번호의 배포 로그를 대조한다. getUser 오류 분기라면 해당 업무 SELECT가 실행되기 전이어야 한다.
4. 제공된 두 info 로그인 이벤트와 실패 요청의 사용자 동일성을 독립적으로 확인한다. 시각만으로 연결하지 않는다.
5. 새 배포 후 `contactPosts`의 `errorName`, stage, hasSessionCookie, statusOrigin과 재인증 결과를 확인한다. 동일 유형이 계속되면 Auth 갱신·쿠키 전파를 조사한다.

추가 효과와 한계:

- 새 공지 작업 경계는 기존에 명시적 getUser가 없었던 상세/변경 요청에도 인증 확인 1회를 추가한다. DB/RPC 권한 검사는 유지하므로 우회하지 않는다. 불필요한 강제 refreshSession이나 앱 전역 폴링은 추가하지 않는다.
- 기존 SDK의 브라우저 락·회전·가시성 처리를 교체하지 않는다. 여러 탭/기기의 실운영 갱신 충돌이 제거됐다고 보장할 수 없다.
- 동일 UUID 저장은 중복 행을 방지하지만 서로 다른 탭의 동일 글 편집은 마지막 저장이 반영되는 기존 정책이다. 전역 직렬화·편집 충돌 검사는 추가하지 않았다.
- 로그인 탭을 원래 탭으로 복귀시키거나 저장을 자동 재개하지 않는다. 탭을 유지하는 방식의 사용성을 실제 모바일 PWA에서도 확인해야 한다.
- 과거 기록은 새 원문/사용자 정보를 복원할 수 없다. 배포 전 열린 구버전 화면에는 새 UI가 자동 주입되지 않는다.
- 운영 배포·실제 데이터 변경·git push는 이번 작업에서 수행하지 않는다. 반영 시 이 앱 변경을 배포하고, 문제 발생 시 앱 커밋을 되돌린다. DB 스키마 롤백은 필요 없다.

참고: [Supabase 세션·Refresh Token 재사용 정책](https://supabase.com/docs/guides/auth/sessions), [SSR 고급 가이드](https://supabase.com/docs/guides/auth/server-side/advanced-guide). 실제 사용 버전의 node_modules 소스를 함께 확인했다.
