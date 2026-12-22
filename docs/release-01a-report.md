# RELEASE-01A 초기 공개 준비 보고서

2026-12-22 JST. 기준 main `d2b09fbcd118efbff8f7d611087cfb47637ffe66`, 작업 브랜치 `codex/release-01a-initial-publication-preparation`.

| 항목                  | 판정                   | 근거                                                                                          |
| --------------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| 기술 준비             | READY_WITH_LIMITATIONS | 기존 DEV-32 엔진과 DESIGN-01C 보존, 게스트 정적 후보·비공개 검토 및 제품 흐름 검증            |
| 실제 콘텐츠 검토      | READY_WITH_LIMITATIONS | 909 일반 후보를 단원별로 정리, 우선 20문항 별도 검산·일본어 보완. 독립 전문 검토 대기         |
| 콘텐츠 공개 승인      | RELEASE_BLOCKED        | 실제 개정별 권리 및 독립 검토·승인 0                                                          |
| 일본어 품질           | READY_WITH_LIMITATIONS | 우선 두 단원 일본어 문항·해설 및 자료 후보 등록, 749 UI 메시지 검토 대기                      |
| 개인정보 및 운영 정책 | RELEASE_BLOCKED        | Profile A 일본어 문안, 법률 자료 및 운영 내용 대조. 법률·독립 언어 검토와 운영 정보 확정 필요 |
| 비회원 초기 공개 준비 | RELEASE_BLOCKED        | 구조 및 합성 브라우저 검증 통과, 실제 승인 자료·정책·기기·주소 조건 미충족                    |
| 실제 배포 승인        | RELEASE_BLOCKED        | 주소 후보 및 명시 승인 절차만 준비                                                            |
| 최종 실제 공개        | RELEASE_BLOCKED        | 최초 배포 승인은 RELEASE-01B에서 별도로 진행                                                  |

## 실제 자료 보존·선정과 검산

착수 시 main 및 원격 일치, 깨끗한 작업 트리. 편집 SQLite 실제 읽기 전용 무결성 검사 및 DEV-32의 등록 개정 canonical registry SHA-256 `8be700d1559764721caa27757df0c160b968474c12b231f1786f25fb00a95edf`를 대조했다. 신규 일본어 62개를 정상 작성자 일괄 등록 및 검토 요청 후, 이전 6,617개 정확 개정과 이전 6,564개 학습 지문·상태가 그대로임을 다시 확인했다. 새 전체 digest `a760739a33e775b0874ce5a65154f66b30caf7d297609c0abeabc4db9250f9d0`.

| 자료                                  |                    최신 논리 ID |
| ------------------------------------- | ------------------------------: |
| 분야 / LEVEL                          |                        22 / 0–9 |
| 실제 독립 문제 (정확 문제 개정 1,082) |                           1,000 |
| 교재 과정 / 단원                      |                         92 / 92 |
| 개념 / 설명                           |                       140 / 360 |
| 풀이 예제                             |                             241 |
| 가상 실습                             |                              79 |
| 그림·차트·지도                        |                              78 |
| 생성 규칙 / 교육과정 후보             |                           4 / 7 |
| 번역 후보                             | 163 (이전 101 + 일본어 신규 62) |

일반 직접 후보 909, 전문 직접 대상 91. 일반 중 기존 고위험 참조 전파 85개는 전문 검토 게이트 유지, 이를 제외한 일반 후보 824개. 기존 DEV-30 전체 1,000문항의 AI 검토 기록·수정 증거 및 최신 정확 지문을 대조했다. [선정 대장](content/release-01a-candidate-ledger.json)의 우선순위는 다음과 같다.

- 1순위 2개 완전 단원/20문항. `course:addition-number-bonds@4` → `unit:addition-number-bonds@4` LEVEL 1 15개, `course:motion-distance-time@2` → `unit:motion-distance-time@2` LEVEL 3 5개. 선수 지식, 교재·개념·예제·그림/표·문항·해설 및 정확 참조 연결 점검. 기존 DEV-32 실제 원고 비공개 흐름, 기초 수준, 검산·공식 자료 및 일본어 보완 가능성을 기준으로 선정했다.
- 2순위 21개 완전 기초 단원/195문항. 기존 자료 중 기초 우선 분야와 적절한 LEVEL, 참조·권리·기존 AI 검토 및 등록 번역 상태에 따라 정렬.
- 3순위 52개 일반 후속 단원/609문항. 4순위 참조전파 전문 검토 8개 단원/85문항. 5순위 직접 전문 검토 9개 단원/91문항.

우선 20문항의 등록 답과 해설을 별도 계산과 대조했다. 객관 17개(선택/복수·수치)와 서술형 모범 답안 3개를 확인했다. 수학의 10 만들기, 등호, 부분합·중복 계수, 두 가지 풀이의 14, 거리·변위 85 m/+35 m, 54 km/h의 40초 600 m, 위치–시간 기울기 +3/−3 m/s, 750 m÷2.5 m/s=5분, 관측 간격 반례를 각각 재계산했다. 계산·등록 정답의 불일치를 발견하지 않았다. 이전 DEV-30의 문항 및 그림 수정 기록은 개정별 증거와 함께 표시했다. AI 계산 증거를 독립 교원·전문가 심사 기록으로 대체하지 않는다.

과정 및 단원의 정확 링크를 재귀적으로 포함하는 우선 후보는 학습 기록 214개 정확 개정(문제 23개 정확 개정, 과정/단원 각각 6개 정확 개정을 포함), 최신 독립 문제 20개, 현재 일본어 번역 71개 정확 개정이다. 이전 정확 개정을 참조하는 질문과 단원·과정을 보존하므로 최신 논리 수와 정확 개정 수는 다르다. 두 단원의 목록용 학문 ID 2개는 기존 공개 목록 구조를 유지한다. 후보에서 기존 보호 정답·고위험 참조 검사 및 실제 public channel 접근 거부 확인. 실제 승인 후에도 최신 개정과 정확 후보, 철회 및 권리를 다시 검증한다.

## 일본어 원고 및 UI 품질

등록한 62개는 문제 18, 해설 23(문제 18·예제 5), 예제 5, 과정 1, 단원 1, 개념 3, 설명 7, 실습 설명 2, 평가 기준 2다. 정확 원문 수치·식·단위·선택 ID·해설 단계·오개념 코드 등을 기존 번역 검증기로 검사했다. 기존 우선 영역 일본어 번역 9개 및 두 단원의 신규 62개를 정확 개정에 연결했다. 우선 최신 20문항과 모든 단계별 해설을 일본어로 읽을 수 있으며 원문 답과의 비교가 가능하다. 도형/차트 라벨의 일본어 대체 설명은 검토 화면에 제공한다. 도식 자체의 별도 번역 승인은 대기다.

LEVEL 1에는 たし算, ひき算, ぜんぶ, 数直線（すうちょくせん） 등 학습자에게 쉬운 표기를 선택했다. LEVEL 3에는 道のり, 変位, 速さ, 速度, m/s, km/h를 구분했다. 문부과학성 산수 해설의 구체물·10의 묶음, 이과의 운동의 빠르기와 방향·관측 방법과 대조했으나 해당 학년 또는 공식 일본 교육과정 대응을 확정하지 않았다. [산수 해설 PDF](https://www.mext.go.jp/content/20211102-mxt_kyoiku02-100002607_04.pdf#page=91) · [일본 중학교 이과 수업 자료](https://www.mext.go.jp/StuDXStyle/20250620-mxt_kyoiku01-000015482_5.pdf#page=4).

기존 일본어 메시지 749개와 영어 749개 키 일치, 동일 영어 문자열 1개는 서비스 브랜드명. 주요 게스트·설정·학습·학습기록·오프라인/백업·정답/해설 문구를 AI로 살폈다. 제품 일본어 UI는 독립 언어 검토 전 `UI_REVIEW_PENDING` 상태이며 현 단계에서 전체 지원으로 표시하지 않는다. 실제 제품의 일반 채점 연습 페이지에 합성 문제 안내가 잘못 표시되는 것을 확인해 검토 화면 전용으로 제한했다. 기존 채점 기능 또는 합성 검토의 안내는 유지하고 public release 회귀 검증에 두 언어의 안내 부재를 추가했다.

## 출처·정확 권리·실제 독립 검토

현재 등록 학습 정확 개정 6,626개, 최신 6,125개, 출처 및 권리 각각 6,728개(기존 외부 출처 102개 및 자체 원고 6,564개, 신규 일본어 후보 62개). 권리 확인 verified 0, 독립 검토 기록 0, 발행 승인 0. 실제 공개 가능 독립 문제·과정·단원 각각 0. 모든 이전 기록, 자체 창작물 CC BY 4.0 정책과 외부·AI 창작권 판단 분리 유지.

- UK 교육부 Year 1–2 및 NZ 교육부 Phase 1 범위에서 부분과 전체, 20 이내 덧셈·뺄셈의 관계를 재확인했다. NZ의 일반 페이지 비상업적 재이용 조건 및 예외 항목 확인. 한국 교육부 고시 원주소·첨부는 확인, 경기도 별책 PDF 직접 접근은 기존 미확인 상태 유지. 일본 공식 근거는 위에서 별도 연결한다. [UK DfE](https://www.gov.uk/government/publications/national-curriculum-in-england-mathematics-programmes-of-study/national-curriculum-in-england-mathematics-programmes-of-study) · [NZ Phase 1](https://newzealandcurriculum.tahurangi.education.govt.nz/nzc---mathematics-and-statistics-phase-1-years-0-3/5637289331.p) · [NZ 권리 안내](https://newzealandcurriculum.tahurangi.education.govt.nz/copyright) · [한국 교육부 고시](https://www.moe.go.kr/boardCnts/viewRenew.do?boardID=141&boardSeq=93458&lev=0&page=1&s=moe&searchType=null&statusYN=W).
- 물리학의 자체 작성 정의와 단위·방향·그래프 해석은 OpenStax Physics §2.2 및 §2.3의 원리로 대조. OpenStax 판본의 Preface 및 최신 라이선스 안내의 표시 차이를 기존 권리 대기에 유지한다. 외부 문장·그림의 복제나 라이선스 승인으로 처리하지 않았다. [속력·속도](https://openstax.org/books/physics/pages/2-2-speed-and-velocity) · [그래프](https://openstax.org/books/physics/pages/2-3-position-vs-time-graphs) · [Preface](https://openstax.org/books/physics/pages/preface) · [라이선스 안내](https://help.openstax.org/s/article/Licensing-information-of-OpenStax-textbooks).
- [일본 문화청 AI와 저작권](https://www.bunka.go.jp/seisaku/chosakuken/aiandcopyright.html)의 사람의 창작 의도 및 창작적 기여 관련 지침과 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)의 권리·귀속을 함께 검토했다. 실제 제3자 권리·창작 경위·권리자 확인이 필요하므로 원고의 AI 이용·자체 주장·외부 참고/번역·그림/데이터/교육과정 후보를 별도 권리 항목으로 분류했다.
- 기존 일반 자료의 분야 검토는 학문 정확성, 접근성, 위험도와 출처·권리 검토가 필요하다. 고위험 직접 및 참조 자료에는 추가 전문가 검토를 유지한다. 번역에는 해당 정확 원문의 독립 언어 및 전문 용어 검토가 추가된다. 승인과 발행 담당은 독립 역할이다. 모든 일반 자료에 고위험과 같은 전문 자격을 요구한다고 임의 확장하지 않으며 실제 적합한 검토자 권한과 발행 조건을 기존 시스템에서 검증한다.

## 비공개 검토 산출물

| 산출물                                                   | 프로젝트 내부 경로                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 검토 화면 시작 (83개 단원, 일반 909문항, 전문 대기 목록) | `.content-store/release01a/review/index.html`                                                                            |
| 우선 수학/물리학 한국어·일본어 검토 화면                 | `.content-store/release01a/review/unit-001.html`, `unit-002.html`                                                        |
| 일본어 UI 749개 메시지 대조표                            | `.content-store/release01a/review/ui-ja.html`                                                                            |
| 모든 일반/전문 문항 선정과 정확 지문                     | `.content-store/release01a/initial-question-selection.json`                                                              |
| 정확 개정 권리 대장 및 권리 증거 입력용 시트             | `.content-store/release01a/exact-rights-ledger.json`, `exact-rights-review-sheet.csv` (6,728 행)                         |
| 우선 후보 214개 정확 키 및 그룹별 1,212 검토 유형 행     | `.content-store/release01a/priority-members-awaiting-approval.json`, `priority-independent-review-sheet.csv`             |
| 일본어 작성·검증·정확 독립 계산 기록                     | `.content-store/release01a/japanese-registration.json`, `registration-evidence.json`, `priority-independent-checks.json` |

우선 문제는 학문·LEVEL, 과정/단원, 정확 ID·개정/지문, 원문 및 일본어, 답·해설, 관련 그림/표, 출처·권리, 실제 수정 기록, AI 검토 결과 및 독립 검토 필요 항목을 제공한다. 일반 909개 전체는 원문 교재식 단원별 화면으로 연결했으며 등록된 해당 정확 일본어 자료는 함께 표시한다. 우선 20문항에 신규 번역을 집중하고 나머지 언어/단원은 독립 검토 대기로 둔다. 정확 개정 단위의 검토 결과 시트는 실제 검토자에게 제공하여 작성하도록 할 수 있다. 비공개 HTML과 CSV, 실제 편집 DB는 GitHub에 포함하지 않는다. 검토 결과 자동 승인 명령은 실행하지 않았다.

PC에서 index HTML 파일을 직접 열거나 `node .content-store/release01a/review-server.mjs`를 실행하여 http://127.0.0.1:4512/ 에 접속한다. 검토 서버는 허용 목록의 HTML만 루프백에 읽기 전용 제공하고 외부 접속, 승인 명령, 그 밖의 프로젝트 파일 접근을 허용하지 않는다. 실제 확인 중에는 키보드로 정답 세부 영역을 펼칠 수 있으며 별도 CSV에 증거를 기록한다.

## Profile A 실제 동작 및 주소

신규 실제 공개 승인이 없으므로 공식 `content:build-public`은 실제 편집 store에서 비어 있는 승인 공개 스냅숏에 대한 진입을 거부했다. 별도 구조 후보 [manifest](release-initial-manifest.json)는 343 파일, 287 HTML, 7,146,628B, 최대 파일 259,628B, 25,366 로컬 링크/리소스 검사, SHA-256 `bc8cf218d4f20cc41eda59e19396914a90e78ad841013a533a54ef2dd6e7c888`. 기존 DEV-32와 같은 digest이며 실제 공개 주소 미정·noindex·승인 교재·단원·독립 문제 각각 0. 실제 전체 파일 manifest는 `.content-store/release01a/structural-candidate/`에 보존했다.

실제 미승인 자료와 분리된 기존 DEV-32 합성 public-shaped fixture를 새 코드로 재빌드하여 507 파일, 8,773,604B, SHA-256 `d1865f2cc7ab70da0f5fc67d0cd594b48a10ea01cae85c1aefcd74a5bbbf8389`, 선택 오프라인 13pack, 28,840 로컬 링크 및 77 참조 링크 확인. 3개 엔진에서 각각 비공개 검토 페이지·키보드·320px/200%·axe, 계정 버튼 없이 게스트 접속, 합성 문제 채점/기기 학습 기록 및 북마크, 선택 오프라인 다운로드·네트워크 단절·재연결을 확인했다. 총 4개 그룹×3 엔진=12 성공, 외부 요청 0, account API 요청 0, GET/HEAD 외 전송 0, 쿠키 0, 페이지 오류 0. 루프백 정적 요청 Chromium 422, Firefox 763, WebKit 421. 선택 교재 pack 494,503B. 첫 시험의 다중 일본어 영역 locator 모호함 교정 및 비공개 검토 페이지의 정확 ID 제목 긴 문자열 때문에 발생한 344px 가로 넘침을 줄바꿈으로 수정했고, 최종 320 CSS px/200% 재시험 통과했다. 물리 iPhone/Android 및 스크린리더/실제 운영 HTTPS 환경은 대기이며 정식 제품의 미승인 자료 공개로 간주하지 않는다.

Cloudflare 계정 `9632c3fc47f622a31e7f55f0a76bd788`만 읽기 조회했다. 해당 계정명·account ID·subdomain `project-everyone-963`, Worker 0개, `project-everyone` 이름 충돌 없음 확인. 후보 `https://project-everyone.project-everyone-963.workers.dev`는 승인 전 미확정이며 아직 공개용 Worker가 없다. DEV-32 Free/결제 수단 없음·청구서 없음 실측을 보존한다. Free 정적 제공의 예상 인프라 운영비 월 0엔, 20,000 파일 및 개별 25 MiB 한도. 이번 단계 비용 발생 리소스 생성·계정 API 및 CPU 시험·Google 변경·도메인/DNS·광고·유료 전환·배포 0. 구독/청구는 운영 전 재확인할 항목이며 이번에 별도 변경/운영 사용을 하지 않았다. [Cloudflare 공식 Static Assets 요금](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) · [Free 한도](https://developers.cloudflare.com/workers/platform/limits/).

비회원 학습에서 공개 교재·개념·문제·채점·서술형 해설·로컬 기록·오답·복습·계획·검색·실습·오프라인·인쇄의 기존 구현을 보존한다. account, Passkey, 동기화·서버 개인정보/진단 전송·광고는 초기 비활성. 이전 DEV-32 계정 CPU p99 12.488ms의 제한은 후속 계정 활성화 단계로 분리한다. 실제 서비스용 일본어 정책 및 개인정보·호스팅·문의·기기 검증은 [정책](release-policy.md)과 [체크리스트](release-checklist.md)에 기록했다.

## RELEASE-01B 결정 및 운영 인계

현재 우선 후보의 정확 214개 개정 및 실제 언어 UI·정책 검증을 위의 자료로 진행할 수 있다. 실제 독립 전문/언어 검토자, 권리 확인 및 별도 발행자, 운영 법률 전문 검토와 미확정 운영 정보, 실제 PC/모바일·보조기기 체크, 초기 주소 및 비회원 Profile A 범위, 사용자의 별도 실제 배포 승인 필요. 이미 승인된 자체 CC BY 4.0 정책, 운영자 이름·문의 이메일, 전 세계 일본 우선·도메인 추후 구매를 재요청하지 않으며 실제 개정별 권리 확인대로 적용한다.

[RELEASE-01B 승인 및 실제 배포 절차](release-01-deployment-plan.md#release-01b-승인-및-실제-배포-순서) 및 [최종 체크리스트](release-checklist.md)에서 실재 승인 증거를 기준으로 승인 공개 후보를 생성한다. 정식 콘텐츠 0개인 상태는 RELEASE_BLOCKED이며, 개발 완료 이후 불필요한 DEV 단계 신설 없이 외부 독립 검토와 권리·정책 확인을 진행한다. 장기 CONTENT-01부터 콘텐츠를 추가하는 구조 및 기존 대규모 검증 결과를 보존한다.

## 검증과 저장공간

실제 일본어 일괄 등록 dry run 62개 정상, 원자적 등록 62개, 정확 검토 요청 62개 성공. 기존 6,617개 개정 복원 digest 일치. DESIGN-01C 원본과 전체 기존 회귀 및 Foundation CI를 기준으로 확인한다. Windows 환경이므로 기존 로컬 CLI, 저장소 내부 TEMP, 캐시 및 설치된 브라우저 재사용. 플랫폼 구조는 변경하지 않았고, 실제 공개 연습 화면에서 합성 테스트 안내를 분리하는 1곳의 소규모 UI 변경 및 기존 public build 테스트 보강만 수행했다. Git 검증과 저장공간은 최종 검사 및 PR/main CI에서 확인한다.

시작 `E:\Project-Everyone`, 2026-12-22 21:23:15 JST, 283,045파일/15,901,563,079B, E: 여유 2,472,909,754,368B. 본 작업의 신규 원고·편집 검토 증거, 실제 후보 및 검증용 합성 산출물은 프로젝트 내부에 유지한다. 기존 대규모 임시 파일의 삭제를 확대하지 않는다. 기존 브라우저 설치 및 Node 재사용, 외부 자동 시스템·브라우저 쓰기의 전체 계측은 미실시.

### 실제 로컬 검사 결과

- 단위 테스트 39개 파일, 364개 통과·1건 기존 Windows 심볼릭 링크 권한 관련 건너뜀(총 365), TypeScript·ESLint·Astro check(139개 파일, 오류/경고/힌트 0), repository/secrets/content/production/localization/제품 링크 전체 성공.
- `test:public-release`는 신규 회귀 포함 합성 후보 498파일·1개 합성 문제·13개 오프라인 pack 및 정확 manifest/링크·비공개 robots 검사 통과. 합성 검토 안내는 public-shaped 제품에 나타나지 않는다.
- 비공개 검토 화면 총 HTML 85개(단원 83개, index, UI 대조표)와 909문항을 다시 계수, 모든 index 로컬 링크 및 noindex, 스크립트 미포함 확인. 실제 편집 DB와 검토 파일 모두 Git 제외 경로 확인.
- 21:46:18 JST 커밋 전 프로젝트 284,046파일/15,947,775,616B, E: 여유 2,472,859,918,336B. 신규 비공개 검토·증거·구조/합성 시험 후보 등 959파일/45,619,000B. 검증 도구 자체의 재생성 가능한 임시 빌드는 실행 종료 시 정상 정리했으며 과거 대규모 검증 자료의 삭제를 확대하지 않았다. 보존 대상의 수동 삭제는 시행하지 않았다.
