# FaithLog

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.


## 공동체 기능 모듈

### 서버 조회 오류 확인

인증 상태·공동체 소속/기능 설정·대시보드 조회 실패는 정상 빈 결과와 구분합니다. 대시보드 카드 조회 실패는 카드 안에 안내하고, 공통 설정 조회 실패는 상위 오류 화면에서 처리합니다. 정상적으로 대시보드 배치 설정이 없는 경우에만 기본 배치를 사용합니다.

오류 화면의 **문의 번호**로 `운영자 → 사용 분석 → 오류 기록`에서 검색하세요. 새 오류는 서버 로그와 Supabase의 `app_errors`에 같은 형식으로 기록됩니다. 숫자로 표시되는 기존 Next.js 오류 번호도 검색할 수 있습니다. 숫자 `digest`는 오류 지문이므로 개별 발생 기록의 고유 키로 사용하지 않습니다. Vercel Runtime Logs는 DB 기록 수집에 실패했을 때의 보조 확인 수단입니다.

개인 입력이 포함될 수 있는 자유 형식 DB 메시지·상세·힌트는 생략하고 허용한 기술적 메시지만 기록합니다. 요청 본문·쿠키·토큰·기도/메모 내용은 공통 로그에 전달하지 않습니다. 조회 재시도는 저장·보상 지급을 자동 재실행하지 않습니다.

### 운영자 오류 기록 수집·조회

공통 형식은 `version`, `reference`, `digest`, `timestamp`, `source`, `category`, `severity`, `operation`, `route`, `code`, `status`, `publicMessage`와 정제한 진단 정보입니다. `source`는 서버 화면·저장/삭제·API·예약 작업·세션 갱신·브라우저를 구분합니다. 입력 조건·로그인·접근 제한·대상 없음·중복/상태 충돌은 경고, 일시 장애·서버 설정·예상 밖 예외는 장애입니다. 단순 클라이언트/서버 입력 검증은 계속 장애 로그를 생성하지 않습니다. 기존 사용 분석의 저장/삭제 실패 횟수와 신규 오류 기록은 수집 범위가 달라 숫자가 일치하지 않을 수 있습니다.

서버에서는 Next.js `after`로 응답 이후 저장을 예약하고, 전역 `onRequestError`에서는 저장 완료를 기다립니다. 같은 문의 번호가 여러 계층에서 관측되면 한 행에 계층을 합치며 원래 작업/원인을 보존합니다. 브라우저 관측이 서버의 신뢰된 진단 내용을 덮어쓸 수 없습니다. 브라우저 보고는 서버가 정해진 코드·경로·작업명으로 재구성하며 원문 예외 메시지·스택·개인 입력을 받지 않습니다. 인증한 사용자만 같은 출처의 `/api/errors`로 보고할 수 있고, 계정당 시간당 신규 60건으로 제한합니다. 통신이 끊긴 브라우저 보고는 정제한 데이터만 로컬에 최대 20건/24시간 보관하고 다음 접속·온라인 복귀에 재전송합니다. 브라우저 보고가 실제 저장 실패나 서버 장애를 확정하는 것은 아닙니다.

오류 목록은 시스템 운영자에게만 표시하고 DB RLS도 일반 회원/비로그인 조회를 차단합니다. 문의 번호/숫자 오류 번호, 분류, 계층, 심각도로 검색하며 한 페이지 20건을 표시합니다. 분석 집계나 오류 목록 조회 실패를 빈 기록으로 표시하지 않습니다. 오류 기록 DB 자체가 장애이거나 브라우저가 종료되면 수집이 누락될 수 있고, 수집/보관 기능 자신의 실패는 재귀적으로 저장하지 않고 최소한의 콘솔 로그만 남깁니다. 새 수집 시작 전에 누락된 과거 오류는 복원하지 않습니다.

운영 반영 순서:

1. 운영 DB에 `supabase/add_error_records.sql`을 적용합니다. 기존 `public.is_operator`가 있는 환경을 전제하며 SQL은 재실행 가능합니다.
2. Vercel Production의 `SUPABASE_SERVICE_ROLE_KEY`와 `CRON_SECRET` 설정을 확인합니다. 키는 서버에서만 사용합니다. 기존 알림 기능과 같은 이름이며 공개 환경 변수로 추가하지 않습니다.
3. 앱을 배포합니다. `vercel.json`의 일일 `/api/cron/errors`가 30일 지난 기록을 삭제합니다. UTC 19시(한국 시간 다음날 04시대)로 설정했으며 Hobby에서는 지정한 시간대 안에서 실행 시점이 달라질 수 있습니다. 기존 매분 알림 작업의 외부 스케줄은 변경하지 않습니다. [Vercel Cron 제한](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
4. 운영자 오류 조회 화면에서 신규 기록이 보이는지 확인하고, 일반 회원은 조회할 수 없는지 확인합니다. 화면의 환경 변수 경고는 설정 누락 확인용이며 실제 연결 성공을 보장하지 않습니다.

`node --test tests/*.test.cjs`로 수집 형식·민감정보 비노출·조회 필터·권한 경계·브라우저 오프라인 재전송을 검증합니다. SQL 검증은 새 로컬 테스트 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/error-records.sql`로 실행합니다. 테스트는 모듈/RLS 기초 스키마를 생성하므로 운영 DB에서 실행하지 않습니다. 서버/브라우저 기록 병합, 일반 회원 쓰기/조회 차단, 수집량 제한, 재전송 허용, 30일 정리를 검사합니다.

### 오류 진단 정보 보강

`supabase/add_error_records.sql` 적용 환경에서는 **`supabase/add_error_diagnostics.sql`을 먼저 실행한 뒤 앱을 배포**합니다. 새 환경 변수는 없습니다. 오류 알림 SQL을 다시 적용해도 후속 성공 기록으로 알림을 재생성하지 않습니다.

- JWT 진단은 정확히 일치하는 `JWT expired`, `JWT issued at future`, `JWT not yet valid`만 원문을 보존합니다. 이미 생략된 과거 원문은 복구할 수 없습니다.
- 브라우저 작업은 `callAction('작업명', 실행함수)`로 명시하고, 허용한 작업명과 통신·시간 초과·배포 불일치 등의 유형만 기록합니다. 입력값이나 원문 예외는 보내지 않습니다.
- 브라우저 화면의 `network_error`·`offline`·`timeout`은 일시 장애로 수집하며, 연결 확인 후 사용자가 직접 다시 불러오도록 안내합니다. 저장·삭제 요청은 자동 재실행하지 않습니다. 일반 `TypeError/unknown`을 네트워크 오류로 단정하지 않고, 서버 오류 digest가 있으면 오프라인 관측보다 우선합니다. 새 분류는 신규 수집부터 적용하며 과거 저장 기록은 변경하지 않습니다. 이번 분류·안내 변경에 추가 SQL·환경 변수는 없습니다.
- 네트워크 원인에서는 `ETIMEDOUT`, `ECONNRESET` 등 허용한 코드만 추출합니다. 주소와 자유 형식 상세는 계속 생략합니다.
- 예약 작업의 같은 대기열 준비 단계가 나중에 성공하면 기존 오류의 `job_recovered_at`에 표시합니다. 실제 알림 수신 확인은 아니며, 성공을 새 장애로 저장하거나 실패 작업을 자동 재시도하지 않습니다.

새 로컬 테스트 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/error-diagnostics.sql`로 후속 성공의 범위·권한·중복 방지를 검사합니다. 운영 DB에서는 테스트 SQL을 실행하지 않습니다.

### 브라우저 요청·환경·복구 상세 관측

**`supabase/add_browser_error_diagnostics.sql`을 기존 `add_error_records.sql` 적용 환경에 먼저 실행한 뒤 앱을 배포합니다.** SQL은 재실행 가능하며 기존 기록은 변경하지 않습니다. 신규 필수 환경 변수는 없습니다. Vercel 시스템 환경 변수가 제공되면 공개 가능한 배포 ID 또는 Git 커밋 ID만 빌드에 포함하고, 확인할 수 없으면 `unknown`으로 남깁니다. Next.js의 배포 라우팅 설정은 변경하지 않습니다.

- 브라우저 상세 자료는 `app_error_observations`에 저장합니다. 서버의 원래 오류 진단을 덮어쓰지 않으며, 운영자 RLS를 적용하고 원본 오류의 30일 정리 시 함께 삭제합니다. 오류당 같은 계정의 최초 관측 1건·복구 관측 최대 12건, 계정당 시간당 신규 관측 최대 60건입니다. 권한 확인에 필요한 계정 ID는 수집 API가 검증한 값만 사용하며 브라우저가 지정할 수 없습니다.
- `pageId`는 화면 방문별 임시 UUID이며 방문 경로가 바뀌면 새로 생성합니다. `errorIndex`는 해당 화면에 새 오류 보고를 추가한 순서입니다. 복구 결과에서는 증가하지 않고 새로 열린 정상 화면은 0일 수 있습니다. `online`은 브라우저의 연결 관측값이며 서버 접근 가능 여부를 보장하지 않습니다. `visibility`와 `displayMode`는 화면 활성 상태·브라우저/PWA 실행 상태입니다.
- `clientDeploymentId`는 브라우저 빌드, `request.serverDeploymentId`는 실제 응답 헤더에서 읽은 배포 버전, `collectorDeploymentId`는 오류 수집 서버의 버전입니다. 서버가 직접 기록한 오류에는 `serverDeploymentId`도 남깁니다. 수집 서버 버전을 실패 요청의 서버 버전으로 해석하지 않습니다.
- 기존 same-origin fetch를 한 번 감싸 요청의 종류와 응답 상태·헤더 도착까지의 시간을 관측합니다. 응답 객체·본문·원래 오류는 그대로 전달하고 요청을 재전송하지 않습니다. 외부 origin, 인증 서버 요청, `/api/errors`와 `/api/analytics`는 관측에서 제외합니다. 지원 브라우저에서는 Next 정적 파일의 Resource Timing도 관측합니다. 응답을 못 받거나 브라우저가 상태를 제공하지 않으면 `httpStatus=null`로 남깁니다. 0을 HTTP 상태로 기록하지 않습니다.
- `request`는 실제 fetch 오류 객체에 연결된 관측 또는 Action 호출 전체 시간입니다. 연결할 수 없는 화면 오류는 `unknown`입니다. `recentRequests`는 최근 10초의 최대 5건이며 원인으로 확정된 요청이 아닙니다. Action 호출 전체 시간과 fetch 응답 헤더까지의 시간, 파일 리소스 전체 시간은 `measurement`로 구분합니다. 브라우저 메모리에는 최대 10건만 유지하고 URL·본문·헤더·쿠키·개인정보는 전송하지 않습니다.
- 복구는 원래 문의 번호·임시 화면 ID·시도 UUID에 연결합니다. 버튼 클릭은 `started`, 같은 경로의 오류 재관측은 `error_again`, 후속 Action 응답은 `action_succeeded/action_rejected/redirected`로 기록합니다. 정상 페이지 분기 커밋은 대시보드·셀·체크리스트의 Marker에서 `page_rendered`로 확인합니다. 이는 모든 중첩 조회나 원래 저장·삭제 성공의 증거가 아닙니다. 다른 화면이나 종료 등에서 결과를 관측하지 못하면 미확인으로 남깁니다. 복구 결과에도 당시의 요청·연결 상태를 첨부합니다.
- 복구 전후 연결을 위해 sessionStorage에 문의 번호·임시 UUID·정제한 경로·시작 시각만 최대 5분 유효하게 보관합니다. 자동 재실행하지 않습니다. 보고 큐는 오류와 복구 합계 최대 20건/24시간이며 오류를 먼저 전송합니다. 복구는 새 장애 행이나 새 장애 푸시를 생성하지 않습니다. 자료는 진단용 브라우저 관측이며 권한 결정·업무 처리 성공 판단에 사용하지 않습니다.

검증: `node --test tests/*.test.cjs`, `node tests/browser-diagnostics.browser.cjs`. SQL은 **새 격리 로컬 DB에서만** `psql -v ON_ERROR_STOP=1 -f tests/browser-error-diagnostics.sql`로 검증합니다. 실제 운영 로그·실기기 PWA 검증과 모의 수집/로컬 DB 검증은 구분합니다. SQL 미적용 등으로 상세 조회가 실패해도 기존 오류 목록은 표시합니다.

### 저장·삭제 오류와 운영 반영

체크리스트·기도·다짐/평가·회원/공동체 관리·설정·알림의 Server Actions와 기기/발송 API는 실패 시 공통 오류 처리와 서버 로그를 사용합니다. 입력/로그인/권한/대상 없음/충돌/일시 장애/서버 설정/기타 오류를 구분하며, DB의 권한 오류(`42501`)는 사용자 권한 문제로 단정하지 않습니다. DB 업무 규칙 오류(`P0001`)도 작업별로 허용한 문구만 표시합니다. 로그의 `category`와 `publicMessage`는 안전하게 변환한 분류/문구입니다. 실제 DB 실패와 처리되지 않은 예외에는 문의 번호가 포함됩니다. 단순 입력 검증 실패는 서버 장애 로그를 남기지 않습니다.

클라이언트에서 응답을 잃으면 서버가 이미 저장했을 수 있으므로 실패라고 단정하거나 자동 재전송하지 않습니다. 입력을 유지하며 현재 상태를 확인하도록 안내합니다. 체크/기도 저장은 원하는 최종 상태를 전송하고, 주간 보상은 기존 DB 잠금과 기수령 검사, 공지 발송은 기존 알림 UUID와 DB 잠금으로 중복 실행을 방지합니다. 모든 신규 생성 작업에 전역 멱등성 키를 추가한 것은 아니므로 셀/커스텀 항목/보너스 정책/기도 차수 생성의 응답을 잃었다면 목록을 확인한 후 재시도해야 합니다.

공동체 개설은 `create_community_with_admin` RPC에서 공동체와 관리자 소속을 한 트랜잭션으로 저장합니다. 화면에서 생성한 동일 UUID로 재요청하면 기존 개설 결과를 사용하며, 다른 사용자의 요청 재사용이나 중복 개설은 차단합니다. 기존에 남아 있는 불완전한 공동체를 자동 삭제하거나 복구하지 않습니다.

**이번 저장 처리 변경은 운영 DB에 `supabase/add_atomic_community_creation.sql`을 먼저 적용한 뒤 앱을 배포해야 합니다.** 기존 모듈 마이그레이션이 적용된 환경이 전제입니다. 환경 변수 추가는 없습니다. SQL은 함수 추가/교체만 하며 기존 데이터를 변경하지 않으므로 구버전 앱과 공존할 수 있습니다. 앱을 되돌려도 추가 함수를 삭제할 필요는 없습니다.

`node --test tests/*.test.cjs`로 오류 분류·민감정보 비노출·저장 실패 시 갱신 방지·입력 보존·알림 UUID 재사용을 검사합니다. SQL 검증은 운영 DB가 아닌 **새 로컬 테스트 DB**에서 `tests/modules-bootstrap.sql`, `CREATE TABLE auth.users(id uuid PRIMARY KEY)`, `supabase/add_atomic_community_creation.sql`, `tests/atomic-community-creation.sql` 순서로 실행합니다. 중복 요청, 다른 사용자의 재사용, 비로그인 호출, 두 번째 INSERT 실패 시 첫 번째 INSERT 롤백을 검사합니다.

공동체 관리자의 `관리자 → 공동체 기능`에서 체크리스트, 다짐/평가, 달란트, 셀, 목양, 주소록을 선택합니다.

- 기존 공동체는 처음 전환할 때 6개 모듈을 유지합니다. 새 공동체는 선택 모듈 없이 시작합니다.
- 달란트는 체크리스트가 필요합니다. 체크리스트를 끄면 달란트도 함께 꺼집니다.
- 셀·목양·주소록은 독립적으로 사용할 수 있습니다. 기록 조회는 체크리스트와 기존 조회 권한이 모두 필요하고, 셀 관계와 목양 관계를 통한 권한은 해당 모듈이 켜져 있을 때만 적용됩니다.
- 홈의 셀 랭킹은 셀과 달란트가 모두 켜져야 표시합니다. 달란트를 꺼도 체크리스트 달성률과 통계는 사용할 수 있습니다.
- 기능을 끄는 동작은 기록·메모·관계·달란트·보상 설정을 삭제하거나 초기화하지 않습니다. 다시 켜면 기존 데이터를 사용합니다.
- 달란트 활성화 전 날짜의 체크와 활성화 전 시작한 주간은 새 보상 대상으로 소급하지 않습니다. 기존 달란트는 보존합니다.
- 회원의 자진 탈퇴는 기존 동작대로 데이터를 보관 처리하며, 꺼진 모듈의 데이터도 DB 트리거에서 함께 처리합니다.

### 운영 반영 순서

기존 DB 스키마와 `fix_perfect_week_bonus_claim.sql` 등이 적용된 환경에서 `supabase/add_community_modules.sql`, `supabase/add_dashboard_layout.sql` 순서로 적용합니다. **구버전 앱이 운영 중인 DB에 모듈 SQL만 단독 적용하면 안 됩니다.** 구버전의 목양 연결 저장과 신규 공동체 생성은 새 DB 정책과 호환되지 않습니다. 별도 테스트 DB에서 먼저 검증하고, 운영 전환은 짧은 점검 시간에 SQL 적용과 새 버전 배포를 함께 진행합니다. 두 마이그레이션 모두 트랜잭션으로 실행되며 재실행해도 저장된 설정을 유지합니다. 과거 SQL 파일을 이후에 다시 적용하면 함수와 정책을 덮어쓸 수 있으므로 신규 마이그레이션을 마지막에 적용합니다.

DB 설정 조회에 실패하면 기능을 임의로 허용하지 않습니다. 신규 앱을 DB 마이그레이션보다 먼저 배포하면 공동체 기능 설정 오류가 표시됩니다. 앱 코드만 이전 버전으로 되돌리면 모듈 설정과 불일치하므로, 운영 롤백 시에도 DB 정책과 앱을 함께 검토해야 합니다.

### 검증

- `node --test tests/*.test.cjs`: 기존 테스트와 64개 모듈 조합, 설정 입력 검증, 기능 중지 후 보상 요청 차단.
- `npx tsc --noEmit`: 타입 검사.
- `node node_modules/next/dist/bin/next build --webpack`: Webpack 프로덕션 빌드. 기본 빌드는 `npm run build`.
- SQL 통합 검사는 운영 DB가 아닌 **새로운 로컬 테스트 DB**에서 `psql -v ON_ERROR_STOP=1 -f tests/modules-bootstrap.sql` 후 `psql -v ON_ERROR_STOP=1 -f tests/community-modules.sql`을 실행합니다. bootstrap은 테스트용 `auth` 스키마, 역할, 테이블을 생성합니다. 실제 PostgreSQL RLS·RPC 권한, 64개 기능 조합, 데이터 보존, 초기 생성, 재배포를 검증합니다.


## 관리자 대시보드 편집

`관리자 → 대시보드 편집`에서 카드 표시 여부를 선택하고 위로/아래로 이동한 뒤 배치 미리보기를 확인하고 저장합니다. 대시보드의 편집 링크로도 이동할 수 있습니다. 저장한 구성은 공동체 전체 회원에게 적용되며 카드 안의 기록과 수치는 각 회원의 데이터입니다. 운영자도 공동체 관리 화면에서 편집할 수 있습니다.

- 편집 가능한 카드는 오늘의 체크리스트, 주간 달성률, 이번 주 다짐, 셀 랭킹, 우리 셀·목양·주소록 바로가기입니다.
- 기본 구성은 기존 요약 카드 4개를 표시하고 바로가기 3개는 숨깁니다. 각 카드의 모듈 조건은 별도로 적용됩니다.
- 표시 여부를 선택해 두어도 필요한 기능이 꺼져 있으면 표시하지 않습니다. 기능을 다시 켜면 보관된 표시 설정과 순서대로 복원합니다.
- 카드를 모두 숨겨도 사용 중인 기능은 메뉴에서 접근할 수 있습니다. 카드 숨김은 기능 비활성화와 다릅니다.
- 숨기거나 사용할 수 없는 카드의 요약 데이터는 대시보드에서 조회하지 않습니다.
- 저장되지 않은 공동체는 기본 구성을 사용합니다. 읽기 권한은 해당 공동체 구성원에게, 저장 권한은 해당 공동체 관리자·부관리자 및 시스템 운영자에게만 부여합니다.

추가 검증: `tests/dashboard-layout.test.cjs`는 카드 순서, 표시 여부, 64개 모듈 조합, 실제 대시보드 렌더링과 숨긴 카드의 조회 생략을 검증합니다. 새 로컬 테스트 DB에서 기존 `tests/modules-bootstrap.sql`을 실행한 뒤 `tests/dashboard-layout.sql`을 실행하면 DB 입력 검증·저장 권한·공동체 격리·설정 보존·재실행을 검사합니다.

## 일천번제

기존 모듈 마이그레이션 이후 `supabase/add_prayer_module.sql`을 한 번 적용하고 앱을 배포합니다. 기존 공동체에는 자동 활성화되지 않습니다. 관리자 페이지의 공동체 기능에서 체크리스트와 일천번제를 켠 뒤, 일천번제 설정에서 시작일·종료일·공동체 목표 시간을 저장합니다.

- 체크리스트의 시스템 기도 항목은 체크 시 바로 저장됩니다. 체크 후 하루 합계를 시간·분으로 입력하고 다른 항목으로 이동하면 자동 저장됩니다. 체크 해제 시 시간도 제거됩니다.
- 날짜 기준은 한국 시간입니다. 시작일과 종료일을 포함하며, 기간 안의 과거 기록은 종료 후에도 수정할 수 있습니다. 미래 날짜는 입력할 수 없고 하루 최대 24시간입니다.
- 최근 7일 밖의 날짜는 기도만 수정할 수 있습니다. 소급 입력에는 달란트를 새로 지급하지 않습니다. 이미 지급된 기도 보상은 체크 해제 시 회수합니다.
- 일천번제 탭에서 개인 누적 시간, 공동체 누적 시간·달성률, 선택 기간 합계를 조회합니다. 개인별 시간은 본인만 조회하며 관리자는 공동체 합계만 확인합니다.
- 차수는 겹치지 않게 생성하며 서로 합산하지 않습니다. 기록이 있는 날짜를 제외하도록 기간을 축소할 수 없습니다. 목표 변경 시 달성률은 새 목표로 계산합니다.
- 모듈을 꺼도 설정과 기록은 보존합니다. 공동체에서 탈퇴한 구성원의 기여는 기존 차수 합계에 보존하며, 탈퇴 후 조회·수정은 허용하지 않습니다.

검증은 `node --test tests/*.test.cjs`와 타입 검사로 진행합니다. SQL 통합 테스트는 운영 DB가 아닌 새 로컬 DB에서 다음 순서로 실행합니다.

```sh
psql -v ON_ERROR_STOP=1 -f tests/modules-bootstrap.sql
psql -v ON_ERROR_STOP=1 -c 'CREATE TABLE auth.users(id uuid PRIMARY KEY)'
psql -v ON_ERROR_STOP=1 -f supabase/add_prayer_module.sql
psql -v ON_ERROR_STOP=1 -f tests/prayer-module.sql
```

SQL 검사는 소급 입력, 수정·반복 저장, 기존 달란트 처리, 합계, 개인 기록 비공개, 권한 차단, 차수 분리, 종료 후 수정 및 비활성화 시 기록 보존을 확인합니다.

## 시스템 운영자의 공동체 강제 통제

운영자 홈에서 공동체의 강제 통제 화면을 열면 공동체 가입 없이도 관리자와 동일한 설정을 관리할 수 있습니다. 모듈 선택, 일천번제 기간·목표 및 차수 설정, 대시보드 배치, 가입 비밀번호, 셀 생성·이름 변경·삭제 및 배정, 부관리자 임명·해제, 회원 내보내기, 목양 관계, 기본·보너스 달란트 정책, 달란트 전체 초기화를 제공합니다. 각 기능의 모듈 활성화 조건은 관리자 화면과 동일하게 적용합니다.

운영자의 설정 권한은 개인 기도 시간 열람 권한을 추가하지 않습니다. 기존 일천번제 SQL이 적용된 환경에서는 이번 화면 수정에 추가 SQL 적용이 필요하지 않습니다. `tests/operator-admin.test.cjs`는 기능 노출, 대상 공동체 전달, 모듈 비활성화 및 접근 차단, 저장 후 운영자 화면 갱신을 검사하며, 일천번제 SQL 테스트는 소속 없는 운영자의 설정·셀 관리·달란트 초기화 권한을 함께 검사합니다.

## 사용 분석 수집

점검 구간 자동 기록·분석 제외는 기존 분석 및 점검 SQL 이후 `supabase/add_maintenance_analytics.sql`을 적용하고 앱을 배포합니다. 이번 2026-12-12 01:00~02:20(한국 시간) 구간도 함께 등록합니다. 운영 반영·검증·취소 절차는 [maintenance_analytics_setup.md](maintenance_analytics_setup.md)를 참고하세요. 원본 이벤트와 오류 진단 기록은 보존합니다.

이벤트 저장은 일반 `INSERT`를 사용합니다. 충돌 대상을 지정한 `upsert`는 SELECT 정책도 검사하므로, 운영자만 분석 기록을 읽을 수 있는 현재 정책에서는 일반 회원의 이벤트 저장이 차단됩니다. 이 수정은 앱 재배포만 필요하며 추가 SQL은 없습니다. 기존에 저장되지 않은 이벤트는 복원할 수 없습니다.

`node --test tests/analytics.test.cjs`로 API 입력 검증과 세션 사용자 식별을 검사합니다. 새 로컬 테스트 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/analytics.sql`을 실행하면 기존 upsert 실패 재현, 일반 회원 두 명의 방문 집계, 분석 조회 제한 및 사용자 ID 위조 차단을 검사합니다. 운영 DB에서는 실행하지 않습니다.

## 공동체 기도 알림

공동체 알림 모듈, 관리자 기도 시각·문구 설정, 개인 기기 등록·수신 동의, 오늘 기도 완료 시 남은 알림 생략을 지원합니다. 공동체 공지·운영자 전체/관리자 대상 알림에 더해 통독·기도·큐티·적용 미완료 알림과 셀 추월·1위 변경 알림을 각각 켜고 끌 수 있습니다. 기존 자유 작성 개인 예약은 보관함으로 전환됩니다. 이번 버전은 기존 알림 SQL 이후 `supabase/add_checklist_rank_alarms.sql`을 한 번 적용하고 배포해야 합니다. 추가 환경 변수나 Cron 작업은 필요 없습니다. 자세한 순서는 [알림 운영 설정](./notifications_setup.md)을 참고하세요.

## 공동체별 테마

관리자 페이지와 운영자 공동체 강제 통제의 ‘테마 색상’에서 핑크·블루·그린·퍼플·오렌지를 선택하고 미리보기 후 저장합니다. 관리자·부관리자는 자기 공동체만, 시스템 운영자는 대상 공동체를 변경할 수 있습니다. 공동체 모듈과 독립적인 설정입니다.

운영에는 기존 스키마 위에 supabase/add_community_themes.sql을 적용한 뒤 앱을 배포합니다. 기존 공동체 설정을 미리 채울 필요는 없으며 설정 없는 공동체는 핑크를 사용합니다. SQL은 재적용해도 저장된 테마를 유지합니다. 마이그레이션 전 앱을 실행하면 기본 핑크로 표시되고 테마 편집은 조회 실패 안내와 함께 비활성화됩니다.

공동체 화면의 배경·버튼·입력·포커스·차트·연간 기록 10단계와 팝업에 적용됩니다. 입력 테두리와 포커스는 대비를 위해 진한 강조색을 사용합니다. 의미가 있는 경고·오류·보너스 색, 앱 아이콘과 PWA 도구 모음은 별도로 유지합니다. 다른 회원의 열린 화면은 새로고침 또는 다음 페이지 이동에서 갱신되며, 전역 운영자·공동체 가입 화면은 기본 핑크입니다.

검증은 node --test tests/*.test.cjs 및 타입 검사로 진행합니다. tests/community-themes.sql은 운영 DB가 아닌 새 빈 로컬 DB에서 psql -v ON_ERROR_STOP=1 -f tests/community-themes.sql로 실행합니다. 합성 사용자로 관리자·부관리자·회원·운영자 권한, 타 공동체 격리와 마이그레이션 재적용을 검사합니다.

## 운영자 오류 푸시

오류 발생을 시스템 운영자에게 알리는 선택 기능입니다. 기존 오류 기록과 Web Push 기반을 재사용하며, 수신 동의·서버 스위치는 기본 꺼짐입니다. 기존 매분 알림 작업에서 독립 처리하고 문의 알림과 수신 정책을 분리합니다. SQL 적용 순서·환경 설정·검증·중단 방법은 [오류 알림 설정](./오류_알림_설정.md)을 참고하세요.

## 공지·소식 미확인 배지

공통 헤더와 내 정보의 종 버튼에 사용자별 읽지 않은 공개 공지·업데이트 수를 표시합니다. 상세 팝업 표시 후 읽음 저장에 성공해야 상태를 갱신하며, 같은 ID의 수정/재공개는 읽음 상태를 유지합니다. 기존 공개 글도 미확인으로 시작합니다. 반영에는 `supabase/add_operator_post_reads.sql` 적용이 필요하며 새 환경 변수나 예약 작업은 없습니다. [공지 배지 설정](./공지_배지_설정.md)을 참고하세요.

## 중보기도 모듈

운영에는 `supabase/add_community_notices.sql` 및 기존 공동체 폐쇄·점검 마이그레이션이 적용된 상태에서 `supabase/add_intercession.sql`을 적용한 후 앱을 배포합니다. 관리자 → 공동체 설정 → 사용 기능에서 중보기도를 선택해 활성화할 수 있습니다. 기존 공동체의 기능 설정은 그대로 유지됩니다.

`tests/intercession.sql`은 새 빈 로컬 테스트 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/intercession.sql`로 실행합니다. 등록·수정·삭제, 기도 참여·취소, 권한 및 참여자 정보 비공개, 비활성화 시 데이터 보존을 검사합니다.
