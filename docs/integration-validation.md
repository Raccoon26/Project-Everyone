# DEV-23 통합 검증 실행 절차

## 범위와 판정 기준

기존 실제 교육 자료와 편집 DB는 읽기 전용 감사 대상으로 유지한다. 규모 검증은 시드가 고정된 테스트 채널에서 진행한다. 테스트 채널의 합성 승인에는 실제 공개 권한이 없다. 기존 단위·브라우저 검사, DESIGN-01C 무결성, 제품 빌드 및 공개 경계를 유지한다. 규모는 재현성, 참조 및 해시 무결성, 정답 검증, 중복·철회·충돌 방지와 실제 도달 수량으로 평가한다. 기존 계약에 지정된 시간과 크기 제한을 그대로 적용한다. 수치 목표가 없는 성능은 실측과 병목을 기록한다.

정적 서버의 요청 비용, 기기 내 계산 및 데이터 저장, 공급자 원격 실행은 각각 별도 계측 범위다. 브라우저 CPU 제한과 네트워크 제한은 모의 환경이다. 실제 사용자 정보, Google 자격 증명, Cloudflare 계정 및 운영 리소스는 규모 실증에 사용하지 않는다.

## 환경과 실행

Git 저장소 안에 전용 임시 디렉터리를 만들고 TEMP/TMP, npm·pnpm·Corepack 저장 위치, Playwright 프로필·결과, 로컬 편집실 및 런타임 캐시를 지정한다. 기존 브라우저와 설치 CLI를 사용한다. Windows 공유 pnpm 잠금 문제는 [개발 규칙](../AGENTS.md)에 따라 설치 CLI 및 전체 Foundation CI로 검증한다. Astro 텔레메트리를 비활성화한다. 원고와 편집 DB를 포함하는 디렉터리에 합성 데이터를 쓰지 않는다.

평소 PR에서는 `pnpm verify`를 유지한다. 다음 규모 측정은 관리되는 로컬 디스크·메모리에서 단계적으로 진행하고 단일 실행 결과를 JSON/JSONL로 저장한다. 도구의 출력 경로는 저장소 안의 별도 무시 대상 디렉터리로 설정한다.

| 대상                           | 재현 명령 및 조건                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 실제 편집 DB, 배치 지문        | `node tools/audit-localization.ts`, `node tools/plan-production.ts` (기존 로컬 원본)                                 |
| 기존 단일 레지스트리·정적 발행 | `node tools/content-scale.ts --ten-percent`                                                                          |
| 전체 장기 목표, 분할 검증      | `node tools/measure-release-partitions.ts 2000000 50000`                                                             |
| 검색 색인                      | `node tools/measure-search.ts 1000 10000 100000 500000 1000000 2000000 --extended`                                   |
| 검색 브라우저                  | `node tools/measure-search-browser.mjs <검색 JSONL>` 및 `--limited` (320px·CPU 4배 제한)                             |
| 문제은행 최대 색인             | `node tools/measure-bank-catalog.ts <정적 발행 JSONL>`, `node tools/measure-bank-catalog-browser.mjs <은행 JSONL> 5` |
| 채점                           | `node tools/measure-grading.ts --extended`                                                                           |
| 로컬 백업                      | `node tools/measure-offline.mjs 1000 10000 100000 500000`                                                            |
| IndexedDB 진도                 | `node tools/measure-progress.mjs 1000 10000 100000`                                                                  |
| 복습 및 계획                   | `node tools/measure-review.mjs` 및 `node tools/measure-planning.mjs`                                                 |
| 계정 동시성                    | `node tools/measure-sync-load.ts 10 100 1000`                                                                        |
| D1 행 계측                     | 기존 `tools/verify-sync-runtime.mjs`의 격리된 Miniflare/workerd 실행                                                 |
| 지식 지도                      | `node tools/measure-knowledge.ts 100000`                                                                             |
| 실습 / 교육과정                | `node tools/measure-laboratory.ts --browser`, `node tools/measure-education.ts`                                      |
| 편집실 SQL 등록                | `node tools/editorial-scale.ts 100000` (합성 전용 `PE_ADMIN_STORE` 지정)                                             |
| 제품 및 검토 빌드 성능         | 제품 빌드 및 `node tools/build-question-review.ts --grading` 후 `node tools/measure-integration-browser.mjs 5`       |
| Free 용량 모델                 | `node tools/usage-model.ts --dev23`                                                                                  |
| 정적 파일 예산                 | `node tools/measure-deployment-budget.ts <검색 root> <정적 발행 JSONL>`                                              |

### 최대 규모 발행 방식

`measure-release-partitions.ts`는 1천, 1만, 10만, 50만, 100만, 200만이라는 체크포인트마다 최대 5만 문항의 참조 폐쇄된 입력을 생성한다. 동일 ID 중복은 디스크 SQLite의 고유 키로 검사한다. 실제 `validateRegistry`와 발행 상태 필터, `stageRelease`, 문제은행 투영 및 규칙 실행을 사용한다. 각 부분의 발행은 테스트 채널에서만 이루어진다. 체크포인트에서는 전체 해당 스냅숏의 SHA-256 재검증과 활성화도 수행한다. 단원 20문항, 단원당 풀이 5개, 10단원당 규칙 1개, 100단원당 실습 1개로 규모를 구성하며 문제 유형·분야·LEVEL·언어·정확 개정·선수관계 및 교육과정은 변한다. 장기 제작 수량과 합성 수량은 별도로 관리한다.

이 방식은 단일 전체 레지스트리를 메모리에 적재하지 않으며 각 파티션은 독립된 참조 폐쇄 및 공유 구조의 사본을 포함한다. 하나의 제품 배포로 통합하는 경우의 상호 참조 전체 검사와 활성화는 별도 범위다. 실패 지점까지의 완료 파티션과 해시를 보존한다. 예를 들어 100만까지 완료한 뒤 중단한 실행의 다음 파티션은 `node tools/measure-release-partitions.ts 2000000 50000 1000000`으로 시작할 수 있다. 재개가 서로 다른 루트를 생성하므로 기존 출력과 후속 출력의 입력 범위와 고유 ID를 별도로 확인한다.

`measure-bank-catalog.ts`는 같은 실행의 발행 파티션에서 실제 문제 행을 읽어 최대 64개 단위의 전체·분야별 색인, 디렉터리, 해시와 정확 ID 찾기 목록을 구성한다. 기존 검토 빌드를 사용하며 끝부분의 합성 문항 상세 하나와 기존 합성 평가 문항 하나를 함께 제공한다. 발행과 병행하려면 두 번째 위치 인수로 목표 문항 수(예: `2000000`)를 지정한다. 완성된 파티션부터 읽고 다음 로그를 최대 10분 동안 기다린다. 최대 규모의 모든 개별 상세·정답 HTML을 생성하는 작업은 별도 배포 용량으로 계산한다.

### 저장공간 및 결과

규모 실행의 원시 로그와 체크포인트는 `.git/dev23-runtime/` 등 전용 저장소 내부 경로에 두고 공개 문서에는 집계만 남긴다. 재생성 가능한 대형 출력은 검증 후 출처·경로를 확인하여 정리한다. 원고, 기존 정답, 실제 편집 DB, 승인 기록과 필수 검증 증거를 유지한다. 실제 운영 측정, 오류·접근성 검토, 무료 한도와 출시 게이트는 [DEV-23 보고서](dev-23-report.md)를 따른다.
