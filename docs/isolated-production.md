# DEV-26 격리 운영 절차

이 절차는 Project Everyone의 승인된 단기 검증 환경에 한정한다. 전용 계정 `9632c3fc47f622a31e7f55f0a76bd788`의 인증·설정·리소스 소유권을 대조하고, Free 활성 구독과 현재 청구 상태를 확인한다. 신규 자원 이름은 `project-everyone-dev26-validation`과 `project-everyone-dev26-validation-db`다. 운영 도메인·기존 자원·광고·결제 및 정식 공개는 별도 승인이다.

2026-12-20 JST 사용자 승인은 위 이름의 Worker 1개와 D1 1개, 기존 workers.dev 주소, 전체 경로 인증, preview URL 비활성화, 합성 학습 자료, 최대 Worker 요청 2,000건 및 D1 쓰기 5,000행·읽기 50,000행 및 두 신규 자원 삭제에 한정되었다. 실제 계정의 Free 상태를 확인한 뒤 생성했다. 이번 검증의 제공자 집계는 2,141 Worker 요청에 도달했다. 이후 서비스 호출을 중단하고 두 신규 자원 모두 삭제했다. 추가 격리 생성과 실증은 새 승인 범위에서만 수행한다. [DEV-26 보고서](dev-26-report.md).

## 구성과 접근 제한

- [격리 Worker](../infrastructure/isolated-worker.ts)는 기존 [운영 Worker](../infrastructure/production-worker.ts)를 호출하기 전에 지정 계정, 정확한 HTTPS origin, 시간 제한, 암호학적 해시로 확인한 일회용 고엔트로피 인증 정보를 검사한다. 오류·무인증·다른 주소는 자산 및 D1에 접근할 수 없다. 인증이 충족된 응답에는 `Cache-Control: private, no-store` 및 `X-Robots-Tag: noindex, nofollow`를 지정한다.
- `assets.run_worker_first: true`, `ASSETS` 바인딩, `html_handling: auto-trailing-slash`, `not_found_handling: 404-page`를 격리 설정에 사용한다. 미인증 자산 직접 접근을 막기 위한 설정이며, 정식 제품의 asset-first와 `/api`·`/api/*`만 Worker-first로 설정하는 원칙을 유지한다. Cloudflare Access는 별도 Zero Trust 승인과 정책 확인 후 검토할 수 있다. [자산 라우팅](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) · [Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).
- 생성 시 `SYNC_ENABLED=0`, `SYNC_READ_ONLY=1`, `ISOLATION_SYNTHETIC_SYNC=0` 및 Google 설정 미지정을 확인한다. 로컬 검증된 합성 세션을 별도 승인된 새 D1에만 등록하며, 합성 모드에서 OAuth start/callback을 차단한다. 실제 Google OAuth는 승인된 테스트 자격 증명과 테스트 계정으로 별도 운영 검증한다. 잠금·재시도·동기화 보호는 기존 엔진을 재사용한다.
- 업로드 및 검증 링크, API 토큰, 일회용 인증 정보, 합성 세션은 Git에 저장하지 않는다. 운영 리소스는 검증과 정리의 매 단계마다 계정과 정확한 이름·ID를 확인한다.

## 후보 생성과 발행

`tools/prepare-isolated-validation.ts`는 기존 제품 빌드를 검사하여 공개 catalog에 미승인 자료가 없는지 확인하고 `.git/dev26-runtime/product-candidate`에 복사한다. 해시와 파일 크기를 재확인한 뒤 Cloudflare 직접 업로드 manifest를 생성한다. Cloudflare의 32자리 업로드 키와 내부 전체 SHA-256 지문을 구별한다. 기존 프로젝트 내부 esbuild를 사용하여 격리 Worker를 bundle한다. API 업로드는 정확한 계정의 `assets-upload-session` → 반환된 bucket별 업로드 → completion JWT를 사용한 version/script 업로드 순서다. 업로드 JWT와 접근용 인증 정보는 응답 출력 및 Git에서 제외한다. [공식 직접 업로드 계약](https://developers.cloudflare.com/workers/static-assets/direct-upload/).

`tools/prepare-isolated-review.ts`는 기존 테스트 grading fixture를 사용해 제한된 검색/문제 페이지와 묶음형 활성 객체만 포함한 초기·갱신·철회 롤백 후보를 생성한다. 정식 제품과 시험 channel을 분리하고 공개 승인된 실제 교육 자료 0개 상태를 보호한다. 파일 생성·manifest 확인·로컬 검증 및 별도 승인된 운영 발행은 개별 단계다. 앱을 활성화하기 전에 route/preview 및 접근 제한을 확인하고, 이전 활성 manifest와 최신 철회 집합을 비교한다. 실제 호스팅 원자성은 갱신 후 실제 새 버전·오래 열린 페이지·이전 주소를 검사하여 확인한다.

## 실제 검증 요청 예산

이번 실증은 클라이언트의 요청 카운터를 개별 실행에서만 제한했다. 공급자 측 `workersInvocationsAdaptive` 집계가 2,141로 나타나 승인된 2,000건을 초과했다. 따라서 실제 요청 수의 상한 확인에는 개별 클라이언트의 카운터만으로 충분하지 않다. 공급자 집계는 적응형 추정이며 지연 및 내부 라우팅·재시도 등으로 차이가 발생할 수 있다. 해당 검증 자원은 삭제되었다.

후속 동의 범위에서는 `tools/isolation-budget.ts`의 단일 로컬 원장을 초기화하고 승인 한도, 누적 예약, 차단 상태를 기록한다. 매 테스트 전에 지정 Worker의 최신 공급자 aggregate와 조회 시점을 환경 변수 `PE_ISOLATION_PROVIDER_REQUESTS`, `PE_ISOLATION_PROVIDER_OBSERVED_AT`, `PE_ISOLATION_PROVIDER_D1_READS`, `PE_ISOLATION_PROVIDER_D1_WRITES`로 전달한다. D1 읽기·쓰기 승인 예산과 누적 예약도 같은 원장에 보존한다. 최신 5분 내 계측이 없거나 이미 차단된 상태는 실행을 거절한다. 계획한 모든 클라이언트 요청의 3배를 보수적으로 예약하고 승인 한도의 20%를 남긴다. 실패·중단·재시도에서도 예약을 재사용하지 않는다. 공급자 실제 집계를 매 실행에서 확인하며 예상 범위를 넘으면 서비스 검증을 즉시 중지한다. 이 보수 산정은 향후 실측으로 검증해야 하며 절대적 공급자 요청 상한을 보증하지 않는다. 승인된 검증 환경에서 주소 및 비밀 확인이 가능할 경우에만 실행한다.

`tools/verify-isolated-remote.ts --assets`는 HTTP 응답의 실제 파일별 SHA-256, `--sync --read-only`는 기존 읽기 전용 동기화 및 세션 경계를 검사한다. `--sync`의 실제 쓰기 및 내용 충돌·내보내기·로그아웃·계정 삭제 검증과 `tools/verify-isolated-release.mjs`의 원격 갱신/철회 검증은 이번 요청 상한에서 미실행이다. `tools/measure-isolated-browser.mjs`는 `PE_ISOLATED_ENGINE`, `PE_ISOLATED_WIDTH`, `PE_ISOLATED_REPETITIONS`, `PE_ISOLATED_CLIENT_LIMIT`으로 한 번에 보수적으로 제한한다. 실패한 요청·측정도 실제 공급자 사용량에 포함하여 매 단계 이후 확인한다. [공급자 집계와 샘플링](https://developers.cloudflare.com/analytics/graphql-api/sampling/).

## 정리 및 복구

운영 경로 삭제 전 마지막 지표와 D1 크기를 기록하고 정확한 생성 ID·계정과 대조한다. 승인된 신규 Worker를 삭제하여 주소를 제거한 후 신규 D1만 삭제한다. 목록을 다시 조회하여 이전 상태를 확인한다. 원고·편집실 DB 및 실제 사용자 데이터에 대한 삭제 권한은 이 검증에 포함되지 않는다. 운영 장애에 대한 실제 서비스 복구는 완료된 로컬 회귀와 구분한다. [운영 대응](production-readiness.md).

## DEV-27 요청 원장과 실증

신규 승인에 따라 Worker `project-everyone-dev27-validation`과 D1 `project-everyone-dev27-validation-db`를 지정했다. 검증 예산 Worker 4,000건, D1 읽기 50,000행·쓰기 5,000행이며 80% 예약 한도를 지킨다. Free/Paid와 무관하게 동일 시험 승인 예산을 적용한다. 승인된 account와 정확한 신규 origin을 재확인한다. 준비 도구는 `.git/dev27-runtime`의 새로운 후보를 생성하며 다른 검증 단계의 이전 자원을 재사용하지 않는다.

`node tools/isolation-ledger.ts init`은 같은 폴더에 SQLite 원장을 독점 생성한다. 이전 원장을 덮어쓸 수 없다. 운영자가 5분 내 정확한 script 사용량과 계정 D1 사용량을 읽고 네 환경 변수에 설정한 뒤 `observe`, 단계별 고유 `PE_ISOLATION_STAGE`와 실제 도구를 실행한다. `status`는 누적 예약·관측 및 단계별 성공/실패, HTTP 상태·요청 유형 집계를 보여 준다. `stop`은 이후 실행을 영구 차단한다. 각 예약은 고유한 실행 소유권과 3배 요청 예약, 20% 예비분을 유지하며 프로세스가 중단된 예약도 소진 처리한다. 새 실행은 기존 관측 요청·행 수에 공급자 지표가 따라잡을 때까지 기다린다. 데이터 손상·시계 역행·단계 만료·중복·키 불일치·초과 시 거절한다. SQLite의 잠금과 원장 무결성 검사는 신뢰되는 로컬 파일 보존을 전제로 한다.

[`isolation-gateway.ts`](../tools/isolation-gateway.ts)는 새 로컬 loopback origin을 열고 모든 브라우저 하위 리소스, API, 서비스 워커와 HTTP 리다이렉트의 요청을 송신 전에 같은 원장에 기록한다. 교차 origin 및 임의 메서드를 거부한다. 인증 정보는 게이트웨이에서만 전달하고 브라우저에 저장하지 않는다. 원격 표본·동기화·발행 폴링 역시 `budgetedFetch`를 사용한다. 수동 재시도를 새 단계로 예약하며 기존 요청의 결과는 보존한다. 로컬 실제 Chromium에서 자동 리소스·서비스 워커·리다이렉트 반복 12건을 허용하고 13번째 송신을 차단했다. [`단위 검사`](../tests/unit/isolation-ledger.test.ts) · [`브라우저 보호 검사`](../tools/verify-isolation-browser-guard.mjs).

공급자 집계는 시차·적응형 추정이 있는 별도 관측치다. 외부 접속, 호스트 내부 동작 및 원장 밖에서 이뤄진 요청까지 완전한 실시간 절대 상한으로 보장할 수 없다. 실제 공급자 지표가 따라잡지 못하거나 지표를 못 얻는 경우 새 단계는 중단한다. 검증 종료 전 및 삭제 후 지연 집계를 확인한다. 격리 Worker 전체 응답은 private/no-store이며 Cloudflare 내부 자산 캐시 HIT/MISS와 브라우저 공개 오프라인 저장을 구분한다.

실제 Google 검증은 새 테스트 클라이언트와 `openid` 범위, 승인된 현재 테스트 계정 및 격리 콜백만 사용하며 합성 세션과 동시에 활성화하지 않는다. 실제 Google 사용자 데이터 정책의 동의는 사용자가 수행한다. [Google OIDC 계약](https://developers.google.com/identity/openid-connect/openid-connect). 환경 설정 없음, 기한 만료 또는 실제 인증 구성 불일치 상태는 차단한다.

직접 브라우저 시험은 자동 원격 요청 보호가 적용되지 않는 별도 방식이다. 사용자가 해당 방식과 별도 시험 예약을 명시적으로 승인한 경우에만 `reserve-manual`로 공통 원장에 3배 예약을 설정하고, 공급자 측 최신 관측을 비교한다. 고유한 `PE_ISOLATION_STAGE`는 `manual-`로 시작하며 `PE_ISOLATED_CLIENT_LIMIT`, `PE_ISOLATION_MANUAL_READS`, `PE_ISOLATION_MANUAL_WRITES`로 직접 시험 범위를 지정한다. 종료 시 새 공급자 지표를 제공하고 `PE_ISOLATION_MANUAL_OUTCOME`에 실제 결과를 기록한 `finish-manual`을 실행한다. 예상 공급자 증분을 초과하거나 수치가 역행하면 중지한다. 수동 시험의 공급자 집계와 자동 송신 관측량은 합산하거나 동일하게 표시하지 않는다. DEV-27에서는 사용자 승인으로 Google 직접 시험 100건을 예상하고 300건을 예약했다. 콜백 실패 후 종료와 지연 집계, 신규 자원 삭제를 [보고서](dev-27-report.md)에 기록했다.

## DEV-28 실제 브라우저 인증

DEV-28 전용 승인과 경로를 위해 `PE_ISOLATION_PLAN=dev28`로 새로운 원장을 사용한다. `ISOLATION_BROWSER_ACCESS`에는 새 고엔트로피 비밀값을 연결한다. 정확한 격리 origin의 `/api/isolation/access`에서 Basic 인증으로 발급한 단기 host-only 쿠키를 통해 Google로부터 돌아오는 콜백까지 접근을 제한한다. production에는 해당 시작 경로가 없다. 진단 목적의 D1 migration 0003 및 `AUTH_DIAGNOSTICS_ENABLED=1`은 별도 승인 및 운영자 조회 범위로 한정한다. 종료 후 비활성화·삭제와 자격 증명 폐기를 확인한다. 실제 로그인과 동기화 성공 및 새 인증 시각 미확인 결과는 [DEV-28 보고서](dev-28-report.md)에 기록한다.

## DEV-29 승인된 Passkey 격리 시험

`PE_ISOLATION_PLAN=dev29` 및 `tools/prepare-isolated-validation.ts --dev29`로 전용 후보와 원장을 생성한다. 지정 계정과 신규 이름을 검증하고 승인된 6,000 Worker 요청, D1 50,000 읽기·5,000 쓰기를 적용한다. 직접 브라우저는 단계별 보수 예약과 20% 예비분, 최신 공급자 집계를 사용한다. API 테스트와 실제 장치의 사용자 확인은 구분한다. 테스트 시 `PASSKEY_ENABLED=1`, D1 migration 0004, 기존 OAuth의 임시 콜백/테스트 자격 증명을 사용하며 완료 후 승인된 신규 자원 및 임시 설정을 정리한다. [DEV-29 결과](dev-29-report.md).

## DEV-31 실제 Google 및 독립 삭제 원장 시험

`PE_ISOLATION_PLAN=dev31`과 `tools/prepare-isolated-validation.ts --dev31`로 전용 격리 후보를 구성한다. 지정 계정, 신규 Worker와 주/원장 D1, 예산 6,000 요청·50,000 읽기·5,000 쓰기, 3배 예약과 예비분을 검증한다. 추가 원장 migration 및 주 DB migration 0005를 적용한다. 실제 복구와 삭제 검증은 [복구 운영 계약](release-recovery.md)에 따라 실행한다. 실제 생성 자원과 임시 OAuth 설정을 정리한 결과는 [DEV-31 보고서](dev-31-report.md)에 기록했다. 다음 시험에는 별도 승인이 필요하다.

## DEV-32

지정 계정의 Workers Free 활성 및 결제 미연결, 청구서 없음 확인 후 합성 Worker 1개와 분리 D1 2개만 신규 구성했다. 70 요청, CPU p99 12.488ms(오류 0), 공급자 읽기 1,510/쓰기 183행, 예약 요청 333/3,000·읽기 7,500/30,000·쓰기 1,500/3,000. 요청 보호 원장을 종료했고 대상 학습·계정·세션·Passkey 0 ਅਤੇ 삭제원장 1을 확인하여 신규 자원 세 개를 정리했다. 마지막 API의 Worker·D1 목록은 각 0개였다. 정식 운영 배포 및 Google OAuth 수정 없음. [CPU 및 정리 근거](dev-32-report.md).
