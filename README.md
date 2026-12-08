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

이벤트 저장은 일반 `INSERT`를 사용합니다. 충돌 대상을 지정한 `upsert`는 SELECT 정책도 검사하므로, 운영자만 분석 기록을 읽을 수 있는 현재 정책에서는 일반 회원의 이벤트 저장이 차단됩니다. 이 수정은 앱 재배포만 필요하며 추가 SQL은 없습니다. 기존에 저장되지 않은 이벤트는 복원할 수 없습니다.

`node --test tests/analytics.test.cjs`로 API 입력 검증과 세션 사용자 식별을 검사합니다. 새 로컬 테스트 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/analytics.sql`을 실행하면 기존 upsert 실패 재현, 일반 회원 두 명의 방문 집계, 분석 조회 제한 및 사용자 ID 위조 차단을 검사합니다. 운영 DB에서는 실행하지 않습니다.

## 공동체 기도 알림

공동체 알림 모듈, 관리자 기도 시각·문구 설정, 개인 기기 등록·수신 동의, 오늘 기도 완료 시 남은 알림 생략을 지원합니다. 공동체 공지·개인 예약·운영자 전체/관리자 대상 알림도 종류별 수신 동의와 함께 제공합니다. 운영 적용에는 알림 DB 마이그레이션, 발송 환경 변수 및 매분 서버 실행 연결이 필요합니다. 자세한 순서는 [알림 운영 설정](./notifications_setup.md)을 참고하세요.
