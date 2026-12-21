# 테스트 및 완료 기준

새 복제본에서 [README](../README.md)의 Node 및 pnpm 버전을 사용한다. `pnpm install --frozen-lockfile`, `pnpm exec playwright install chromium firefox webkit` 및 `pnpm verify`가 DEV-00 검증 경로다. Linux의 신규 테스트 시스템에서는 Playwright 브라우저 OS 패키지도 설치한다. 개발 화면과 브라우저 수신 주소는 로컬 loopback이다. 루트에서 `pnpm model:usage`로 무료 사용량 계산을 재현한다.

| 게이트                     | 증거                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 디자인 무결성              | 승인된 체크섬 매니페스트 자체 SHA, 152개 항목 및 153개 전체 파일 집합 검사                                                                                                                                           |
| 요구사항 추적 가능성       | v1.2 8개 섹션, DEV-00 19개 섹션, 인용 근거 파일 및 표식, DEV-00~25의 연속 단계. CI 검사는 구조적 추적이며 제품의 기능 충족 확인은 별도 리뷰                                                                          |
| 학문·언어·지역·콘텐츠 검증 | 22개 초기 학문·33개 언어 후보, 추가 분야 등록, 데이터 형식과 지역 독립성. 중복·깨진 참조·알 수 없는 언어·지역 오류·콘텐츠 개정 불일치·미검증 공개·지원하지 않는 스키마 버전·미등록 분야·고위험 검토에 대한 부정 사례 |
| 작업 환경 및 공급망        | 고정 Node 및 pnpm, frozen 설치, TypeScript/Astro 진단, ESLint·Prettier, 공개 보안 권고 및 비밀 패턴, 정적 빌드                                                                                                       |
| 브라우저                   | 빌드 결과에 대해 JavaScript 없이 초기 HTML과 키보드 링크 사용, 390·820·1440px overflow 및 axe 검사                                                                                                                   |
| CI·병합                    | 동일 SHA의 Foundation CI 통과와 리뷰·브랜치 보호 상태 확인. 포괄적인 WCAG 및 운영 환경 검증은 후속 단계                                                                                                              |
| 제품 승인·운영 경계        | 승인 원본 보존, 배포 인프라/과금 및 개인정보 수집 제외, 미구현 항목과 사용자 승인 대기 목록 공개                                                                                                                     |

DEV-01 이후는 로드맵 단계별 기준으로 검증한다. 출시 전 [보안 위협 모델](security.md), [접근성 매트릭스](accessibility.md), [콘텐츠 공개 기준](content-quality.md), [무료 운영 정책](free-operations.md) 전체를 확인한다.

## DEV-01 회귀 범위

DEV-00 명령을 유지하며 브라우저 설치 범위에 Firefox와 WebKit을 추가했다. 제품 출력과 검토 출력의 분리, 공통 구성·테마·모바일·RTL·광고 예외의 근거와 결과는 [DEV-01 검증](design-system/verification.md)에 있다.

## DEV-02 제품 빌드 검증

`pnpm build` 뒤 `pnpm check:product`는 HTML 링크·리소스·폼 대상 및 내부 검토 경로 누출을 검사한다. `pnpm test:browser`는 그 제품 결과와 별도 검토·합성 빌드를 서로 다른 loopback 포트에서 제공한다. 기존 DEV-00 검증은 검토 빌드의 `/foundation-check/`에서 동일한 단언을 실행한다. [제품 검증 범위](web/verification.md)

`pnpm verify`는 DEV-03에서 등록·권리·정적 후보·철회·롤백 회귀에 `pnpm content:scale-test`를 추가한다. 브라우저는 기존 제품 탐색과 격리된 새 학문·이전 URL 경로를 확인한다. [합성 규모 실측](content/scale.md)

DEV-08은 `pnpm verify`에 채점 검토 빌드와 3개 브라우저 프로젝트, `pnpm grading:scale-test`를 연결한다. 승인 경계, 파일 손상, 고정·생성 평가, 가중 부분 답안, 키보드·너비·RTL을 테스트한다. [채점 검증 범위와 장치 제한](dev-08-report.md)

DEV-09 브라우저 검사는 기존 채점 검토 origin에서 IndexedDB, 정확한 연습 복원, 백업, 오류 및 다중 탭을 테스트한다. Windows에서 심볼릭 링크 생성 권한이 없는 경우 기존 미디어 케이스의 EPERM을 별도 기록한다. Foundation CI의 Linux 검증에서 원래 단언을 실행한다. [DEV-09 검증](progress/verification.md)

DEV-10 복습 단위 시험과 IndexedDB 브라우저 통합을 동일한 `pnpm verify`에 연결한다. 브라우저는 제품의 빈 복습 경로와 별도 채점 origin에서 오답·유사 문제·변형·카드·다중 탭·오프라인·마이그레이션을 검증한다. 규모 실측은 검토 전용 로컬 명령으로 재현한다. [검증](review/verification.md) · [실측](review/performance.md)

## DEV-29 민감 작업 보안 검사

`node node_modules/vitest/vitest.mjs run tests/unit/passkey-security.test.ts`는 서버 nonce, origin·RP ID, ES256 서명·사용자 확인, 다른 계정·세션·목적, 일회성·만료, 복구·동시 삭제·정리 장애 및 전송 중 세션 철회 경계를 합성 키와 SQLite에서 검증한다. `tools/verify-oidc-runtime.mjs --passkey`는 저장소 내부의 기존 Miniflare 런타임·임시 경로를 명시하고 모의 Google과 실제 Worker 모듈 호출을 검증한다. Chromium 가상 인증기 검사는 실제 브라우저 API 및 사이트 보안 경계를 검증하고 Firefox/WebKit은 기존 회귀 및 접근성 검사에 포함한다. 실제 장치 인증은 별도의 승인된 격리 단계에서 사용자가 수행했으며 실제 운영·실제 모바일·스크린리더와 분리한다. [DEV-29 보고서](dev-29-report.md).
