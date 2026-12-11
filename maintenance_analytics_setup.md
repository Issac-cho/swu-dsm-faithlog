# 점검 이력과 사용 분석 제외

## 운영 반영

기존 `supabase/add_usage_analytics.sql`과 `supabase/add_maintenance_mode.sql`이 적용된 환경에서 DB 소유자가 SQL Editor로 **`supabase/add_maintenance_analytics.sql` 전체를 실행**한 뒤 새 앱을 배포한다. 원본 사용 이벤트와 오류 기록은 삭제하지 않는다. 앱에 운영 DB 소유자 접속 정보를 추가하지 않는다.

이 마이그레이션은 다음을 함께 반영한다.

- 2026-12-12 01:00 이상~02:20 미만(한국 시간) 과거 점검 구간 한 건 등록.
- DB의 실제 `off → locked/verify` 전환 시 점검 시작, `locked/verify → off` 시 종료. 중간 locked ↔ verify는 같은 이력 유지.
- 원본을 보존하고 모든 사용 통계에서 활성 점검 구간 제외.
- 사용 분석 페이지의 과거 구간 등록·제외 취소 및 목록 조회.

SQL은 재실행해도 이번 구간을 중복 생성하거나 취소한 제외를 다시 활성화하지 않는다. 설치 당시 이미 점검 중이면 설치 시각부터 열린 자동 구간을 만들며, 실제 과거 시작을 추측하지 않는다. 설치 전 시간은 확인된 수동 구간으로 보완한다.

새 앱은 제외 기능이 없는 구버전 요약을 정상 분석으로 표시하지 않는다. SQL 미적용 시 안내가 표시된다. 기존 분석 SQL을 다시 실행해 요약 함수를 덮어쓴 경우에는 이 마이그레이션을 마지막에 다시 적용한다. 점검 모드 SQL은 새 버전의 파일을 사용한다. 이력 테이블은 내부 점검 제어 데이터이므로 일반 업무 쓰기 차단 대상에서 제외하지만, 앱 역할에는 직접 쓰기 권한을 주지 않는다.

## 정상 동작 확인

적용 전에 기존 분석 화면의 수치와 원본 이벤트 수를 기록한다. 적용 후 사용 분석에서 ‘점검 구간 제외 적용’, 이번 구간과 변경된 집계를 확인하고 원본 수는 동일한지 확인한다. 같은 시간에 실제 사용자가 이용한 활동도 함께 제외된다.

SQL Editor에서 다음은 읽기 전용 확인이다.

```sql
SELECT id, started_at AT TIME ZONE 'Asia/Seoul' AS start_kst,
  ended_at AT TIME ZONE 'Asia/Seoul' AS end_kst, source, reason, cancelled_at
FROM public.maintenance_analytics_periods
ORDER BY started_at DESC;

SELECT count(*) AS raw_events,
  count(*) FILTER (WHERE created_at >= '2026-12-12T01:00:00+09:00'
    AND created_at < '2026-12-12T02:20:00+09:00') AS events_in_historical_window
FROM public.usage_events;
```

다음 실제 점검에서는 기존 `maintenance_setup.md` 절차대로 모드를 전환하고 자동 이력 한 건이 생성·종료됐는지 확인한다. 분석 검증만을 위해 운영 서비스를 임의로 점검 상태로 바꾸지 않는다.

## 운영자 사용법

운영자 → 사용 분석 → 점검 제외 구간에서 한국 시간의 과거 시작·종료와 사유를 입력한다. 구간은 시작 포함·종료 제외다. 입력한 종료 시각 이후는 정상 집계한다. 진행 중인 자동 점검은 열린 구간으로 즉시 제외한다.

종료된 구간은 취소 사유를 입력해 제외를 취소할 수 있다. 시간·원본을 덮어쓰거나 삭제하지 않으며, 같은 시간에 다른 활성 구간이 있으면 그 구간은 계속 제외된다. 구간을 정정하려면 기존 제외 취소 후 새 구간을 등록한다. 등록·취소는 시스템 운영자가 정상 운영 중에만 수행한다.

서버 환경 변수의 안내 시각은 자동 기록 기준이 아니다. 서버 배포 시각과 DB 모드 전환 시각에 차이가 있으면 수동 보완 구간을 등록한다. 집계는 DB 저장 시각 기준이므로 브라우저 전송 지연은 보정하지 않는다. 별도 오류 진단·오류 알림 정책도 바꾸지 않는다.

## 격리 DB 검증

운영 DB에서 테스트 SQL을 실행하지 않는다. PostgreSQL 17의 빈 테스트 DB 두 개를 준비한다.

1. 첫 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/maintenance.sql` 실행 후 `tests/maintenance-analytics-install.sql`을 실행한다. 기존 점검 보호와 locked 상태 최초 설치·재설치를 검증한다.
2. 두 번째 빈 DB에서 `psql -v ON_ERROR_STOP=1 -f tests/maintenance-analytics.sql`을 실행한다. 이 파일은 최소 분석 스키마도 설치한다. 이번 구간·경계·7/30/90일·방문자·기능·실패·중첩·취소·권한·전환·원본 보존·실패 롤백을 확인한다.
3. 두 번째 DB 서버가 실행 중일 때 `./tests/maintenance-analytics-concurrency.ps1 -Port <포트> -Database <DB명>`과 `./tests/maintenance-concurrency.ps1 -Port <포트> -Database <DB명>`을 실행한다. 동시 RPC/직접 UPDATE와 진행 중 쓰기를 기다리는 점검 전환을 확인한다. 두 스크립트는 DB 소유자로 실행하고 테스트 데이터를 변경한다.
4. 앱 회귀는 `node --test tests/*.test.cjs`, `npx tsc --noEmit`, 관련 파일 ESLint와 `npm run build`로 검사한다.

## 복구와 롤백

2026-12-12 로컬 검증: 자동 테스트 139개, 타입 검사, 변경 파일 ESLint와 프로덕션 빌드 통과. PostgreSQL 17 격리 DB에서 기존 점검 보호, locked 최초 설치·재설치, 이번 구간·전체 집계·권한·취소·원본 보존·실패 롤백 및 두 동시성 스크립트를 확인했다. 운영 DB 적용·실제 배포 후 화면 조작은 수행하지 않았다.

서비스 재개 전환과 이력 종료는 원자적으로 처리된다. 이력 저장 실패 시 모드 전환도 롤백되므로, 모드와 SQL 오류를 확인하고 원인을 해결한 뒤 같은 전환을 재시도한다. 이력을 삭제하거나 트리거를 끄는 방식으로 통과시키지 않는다.

기존 앱으로 롤백해도 DB 이력과 원본은 유지한다. 기존 요약 함수까지 복구하면 점검 활동이 분석에 다시 포함될 수 있다. DB 백업·복구 대상에 `maintenance_state`와 `maintenance_analytics_periods`를 함께 포함하고 복구 후 현재 모드와 열린 구간의 일치 여부를 확인한다.
