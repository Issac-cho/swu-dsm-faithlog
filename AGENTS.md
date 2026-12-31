<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## FaithLog 핵심 기준

- FaithLog는 다양한 공동체와 구성원의 기독교 신앙·영성생활 기록과 나눔을 돕는 모바일 중심 PWA다.
- 학생·특정 학교·청년만을 위한 서비스가 아니다. 기존 이름·저장소명·초기 도입 사례로 이용 대상을 한정하지 않는다.
- 현재 표시 이름은 `FaithLog`다. `슈데페`·`SWU-DSM-FaithLog`는 이전 이름이며, 주소·저장소·폴더명 변경은 별도 작업이다.
- 공동체마다 필요한 모듈을 선택한다. 새 모듈을 모든 공동체의 필수 기능으로 가정하지 않는다.
- 일반회원·관리자·부관리자는 공동체 역할이고, 시스템 운영자는 별도 전역 역할이다. 권한과 공동체 간 데이터 격리를 유지한다.
- 주요 도메인은 체크리스트·기록/메모·주간 다짐/평가·달란트·셀/목양·일천번제다. ‘적용’은 말씀을 삶에서 실천할 구체적 행동을 뜻한다.
- 날짜 정책은 한국 시간 기준을 확인한다. 기록 보존·보상·모듈 중지·공동체 폐쇄의 기존 정책을 임의로 바꾸지 않는다.
- 운영 중인 서비스다. 기존 인증·기록·권한·PWA 동작을 유지하고, 로컬 실행도 운영 Supabase에 연결될 수 있음을 확인한다.
- 확정되지 않은 대상·요구사항·정책을 사실처럼 쓰지 않는다. 불명확한 내용은 가정임을 밝히고 중요한 결정은 사용자에게 확인한다.
- 공통 문서를 전부 읽기보다 이번 작업에 필요한 코드·최신 명세만 확인한다. 과거 PRD·취업용 `project.md`는 최신 정책과 다를 수 있다.
- 사용자에게는 핵심 결과와 다음 행동을 짧게 번호로 안내한다. 긴 설명이나 새 문서를 기본 산출물로 만들지 않는다.
