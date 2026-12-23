# Project-Everyone

## 전체 언어 및 교육 표현 품질

[LOCALIZATION-QUALITY-01 보고서](docs/localization-quality-01-report.md), [문맥별 용어 대장](content/localization/terminology.json), [언어별·학문별 조사](docs/localization/quality-01-audit.json) 및 [영구 품질 기준](docs/localization/quality-standard.md)을 기준으로 한다. 전체 33개 언어 후보와 22개 학문을 대상으로 관리하며 제품 UI와 검토용 미리보기, 교육 자료의 독립 승인 상태를 구분한다.

[LQ-02F 보고서](docs/localization-quality-02f-report.md)와 [진행 대장](content/localization/quality-progress.json)에서 33개 언어의 공통 및 11개 섹션 사전 직접 검토를 확인할 수 있다. 복습·학습 계획·개념 관계도의 잔여 검토 9,537개 슬롯을 완료해 식별된 전체 UI 사전 44,583/44,583개(100%)의 Codex 직접 대조 기록을 확보했다. 112개 문맥별 용어와 정확 개정·언어 검토 기준을 LQ-03에 적용한다. 독립 언어 검토와 출시 승인은 대기 중이며 `RELEASE_BLOCKED`를 유지한다.

[LQ-03A 보고서](docs/localization-quality-03a-report.md)와 [교육 현지화 대장](docs/localization/quality-03a-audit.json)에서 22개 학문·33개 언어의 기존 교육 원문과 실제 번역 후보를 추적한다. 신규 후보 190개를 로컬 편집실에 등록하고 기존 25개를 재검토했다. 기존 계약의 140,544개 타 언어 슬롯 중 353개에 후보가 있으며, 독립 검토와 정식 공개는 대기 상태다. 정확 원문·정답·개정과 비공개 데이터 보존 원칙을 적용해 후속 배치에서 계속 작성한다.

## 공식 디자인 기준

승인된 디자인 스타일은 **DESIGN-01C**입니다. 공식 기준 자료는 [design/baseline-01c/](design/baseline-01c/)에 있습니다. 확장된 34개 화면은 디자인 검토와 향후 개발에 참고합니다.

- [승인된 DESIGN-01C 원본](design/baseline-01c/reference/)
- [통합 HTML 프로토타입](design/baseline-01c/prototype.html)과 [전체 디자인 갤러리](design/baseline-01c/gallery.html)
- [디자인 명세](design/baseline-01c/docs/DESIGN-SPEC.md)와 [화면 목록](design/baseline-01c/screens.json)
- [프로젝트 요구사항 v1.2](design/baseline-01c/docs/PROJECT-REQUIREMENTS.md)와 [전체 개발 로드맵](design/baseline-01c/docs/PROJECT-REQUIREMENTS.md#로드맵-v12)
- [패키지 안내](design/baseline-01c/README.md), [렌더링 검사 결과](design/baseline-01c/docs/render-results.json), [SHA-256 체크섬](design/baseline-01c/SHA256SUMS.txt)

확장 화면은 `DESIGN_REVIEW` 상태입니다. 초기 설계 범위에 전체 학문 분야를 포함하며, 신규 분야와 콘텐츠를 추가하고 기존 학습 기록을 보호할 수 있도록 확장성을 유지합니다. 무료 운영 원칙을 유지합니다.

## DEV-00 개발 환경

Node `24.19.0` 및 pnpm `12.29.0`을 사용합니다. pnpm이 없거나 버전이 다르면 `npm install --global pnpm@12.29.0`으로 준비합니다.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
pnpm verify
```

새 Linux 테스트 환경은 `pnpm exec playwright install --with-deps chromium firefox webkit`으로 브라우저 및 OS 패키지를 준비할 수 있습니다. `pnpm dev`는 로컬 제품 홈페이지를 실행하고, `pnpm build`는 `apps/web/dist/`에 정적 HTML을 생성합니다. 브라우저 검사 포트는 `FOUNDATION_PORT`로 바꿀 수 있습니다. DEV-00에는 계정 자격 증명이 필요하지 않습니다. 플랫폼별 환경 설정 예제는 [환경 파일](.env.example)을 참고하세요.

- [개발 규칙](AGENTS.md), [요구사항 추적표](docs/requirements-trace.md), [상세 로드맵](docs/roadmap.md)
- [시스템 아키텍처](docs/architecture.md), [기술 스택과 ADR](docs/technology.md), [무료 운영과 추정](docs/free-operations.md)
- [콘텐츠 데이터 모델](docs/content-model.md), [확장성](docs/scale.md), [다국어·지역 설계](docs/localization.md)
- [보안](docs/security.md), [인증과 개인정보](docs/privacy.md), [접근성](docs/accessibility.md), [콘텐츠 품질](docs/content-quality.md)
- [테스트 및 완료 기준](docs/testing.md), [DEV-00 완료 보고서](docs/dev-00-report.md)

DEV-00 기술 검증 페이지는 로컬 검토용 `/foundation-check/`에 있습니다.

## DEV-01 DESIGN-01C 디자인 시스템

```sh
pnpm dev
# http://127.0.0.1:4321/design-system/
```

[구현 명세와 컴포넌트 목록](docs/design-system/README.md), [34개 화면 매핑](docs/design-system/screen-map.md), [대표 렌더링 비교](docs/design-system/comparison.md), [DEV-01 보고서](docs/dev-01-report.md)를 참고하세요. 검토용 정적 파일은 `pnpm build:design-review`로 생성합니다. `pnpm build`는 정식 정적 출력 경로에 검토 페이지를 추가하지 않습니다.

Foundation CI와 같은 브라우저 검증을 로컬에서 실행하려면 `pnpm exec playwright install chromium firefox webkit` 후 `pnpm verify`를 실행합니다. 전용 Cloudflare 작업은 [영구 계정 제한](docs/cloudflare-account.md)을 따릅니다.

## DEV-02 정적 교육 포털

```sh
pnpm install --frozen-lockfile
pnpm dev --port 4324
# http://127.0.0.1:4324/
```

홈과 `/subjects/`, `/courses/`, `/search/`에서 22개 학문 및 과정 개요를 둘러볼 수 있습니다. 검색·필터·정렬·페이지 상태는 URL로 공유할 수 있습니다. 과정 개요는 개설 준비 자료이며, 회원가입 없이 이용할 수 있습니다. 화면 테마는 하단에서 바꿀 수 있습니다.

`pnpm build`는 제품 전용 `apps/web/dist/`에 정적 출력을 생성합니다. 제품 빌드에는 디자인 갤러리·기술 검증 페이지·합성 콘텐츠가 포함되지 않습니다. `pnpm check:product`는 출력 후 링크와 내부 빌드 분리를 확인합니다. `pnpm verify`는 별도 검토·합성 빌드를 만들고 세 브라우저에서 기존 테스트와 제품 동작을 검증합니다.

- [제품 라우팅·탐색·데이터 계약](docs/web/navigation.md) · [34개 화면 상태](docs/web/screen-status.md)
- [디자인 비교와 제품 캡처](docs/web/comparison.md) · [접근성 및 보안 검증](docs/web/verification.md) · [성능 실측](docs/web/performance.md)
- [DEV-02 보고서](docs/dev-02-report.md)

## DEV-03 콘텐츠 등록

기존 등록 자료는 v2 어댑터를 거쳐 정적 탐색을 생성한다. 학습 자료는 개정·참조·출처·권리를 검증하고 별도 스냅숏으로 만든다. 등록은 `pnpm content:validate`, `pnpm content:register`, `pnpm content:migrate`를 사용한다. 공개 후보가 비어 있어 기존 9개 과정은 개설 준비 상태이며 운영 발행은 연결하지 않았다. [등록 사용법](docs/content/engine.md) · [스냅숏 및 롤백](docs/content/release.md) · [DEV-03 보고서](docs/dev-03-report.md)

## DEV-04 다국어 포털

`pnpm build` 후 `pnpm preview`로 한국어 원본과 영어 폴백을 확인한다. `pnpm build:locale-preview` 후 `pnpm preview:locales`는 http://127.0.0.1:4325 에서 현재 등록된 33개 언어의 로컬 미리보기를 연다. 접속 국가 모의 설정과 언어별 상태는 [구현 명세](docs/localization/implementation.md) 및 [지원 상태](docs/localization/languages.md)에 있다.

## DEV-05 교과서와 학습 렌더러

```sh
pnpm build:learning-review
pnpm preview:learning
```

[로컬 교과서 검토](http://127.0.0.1:4326/en/learn/)에서 장·절·단원, 설명 수준, 단계별 풀이·대체 풀이, 이전/다음, 이중 언어와 인쇄를 확인한다. 제품의 `/learn/`은 정식 교과서 공개 0건 상태를 안내한다. 검토 출력은 별도 로컬 경로에 생성한다.

[아키텍처](docs/learning/architecture.md) · [콘텐츠 등록](docs/learning/writing.md) · [대표 화면과 접근성](docs/learning/verification.md) · [성능 실측](docs/learning/performance.md) · [DEV-05 보고서](docs/dev-05-report.md) · [전 학문 영구 요구사항](docs/content/all-disciplines.md)

## DEV-06 학습 미디어

`pnpm build:learning-review`와 `pnpm preview:learning`으로 합성 미디어 검토를 실행한다. 검토 교재의 `/en/courses/reader-media/textbook/`에서 수식·그림·차트·지도·연대표·음성과 읽기 보조 표시를 확인할 수 있다. [미디어 등록 및 안전성](docs/media/engine.md) · [DEV-06 검증 보고서](docs/dev-06-report.md)

## DEV-07 문제은행 및 출제

`pnpm build:question-review`를 실행한 뒤 `pnpm preview:questions`에서 합성 문제를 선택하고 답안을 입력할 수 있습니다. 검토 경로는 `/en/practice/` 또는 `/ko/practice/`입니다. [등록·개정·출제 계약](docs/questions/engine.md) · [실증 및 검증 보고서](docs/dev-07-report.md)

DEV-08 채점은 합성 검토 빌드에서 확인한다. `pnpm build:grading-review` 뒤 `pnpm preview:grading`으로 루프백 서버를 시작하고 `/ko/practice/`를 연다. 정책·정답 등록과 지원 범위는 [채점 엔진 계약](docs/grading/engine.md), 정확성·성능·접근성 결과는 [DEV-08 보고서](docs/dev-08-report.md)에 기록한다.

## DEV-09 개인 학습 기록

제품의 `/my-learning/`에서 비회원 기록, 통계, 달력, 북마크, 노트, 목표와 기기 내 백업을 관리한다. 합성 교재와 문제를 직접 풀어 저장을 검토하려면 `pnpm build:grading-review` 및 `pnpm preview:grading`을 실행한다. 읽기와 문제 풀이 뒤 같은 주소의 [개인 학습방](http://127.0.0.1:4328/en/my-learning/)을 연다.

[저장·평가 정책](docs/progress/architecture.md) · [사용 및 백업](docs/progress/data.md) · [DEV-09 검증](docs/dev-09-report.md)

## DEV-10 오답 노트와 복습

비회원도 같은 기기의 IndexedDB에서 오답·부분 정답·도움받은 시도를 확인하고, 공개 범위에 있는 문제를 다시 풀거나 유사 문제를 연습할 수 있습니다. 개인 카드와 덱, 간격 반복, 복습 달력·통계를 `/ko/my-learning/review/`에서 사용합니다. `pnpm build`와 `pnpm preview`로 제품을 확인하고, 합성 문제는 `pnpm build:grading-review`와 `pnpm preview:grading`으로 검토합니다. [DEV-10 보고서](docs/dev-10-report.md)

## DEV-11 학습 계획과 자가 평가

개인 계획, 주·월 일정, 오늘의 학습, 자기 신고 LEVEL은 `/ko/my-learning/planning/`에 있습니다. 로컬 검토에서 `pnpm build:grading-review`와 `pnpm preview:grading`을 실행하고 `http://127.0.0.1:4328/en/my-learning/planning/`에서 합성 진단과 모의시험을 확인합니다. 제품 빌드는 승인 자료가 없는 시험에 미제공 상태를 표시합니다. [학습 계획 계약](docs/planning/architecture.md) · [평가 계약](docs/planning/exams.md) · [DEV-11 보고서](docs/dev-11-report.md)

## DEV-12 지식 지도와 개인 학습 경로

`pnpm build:grading-review`와 `pnpm preview:grading`을 실행한 후 [로컬 학문 지도](http://127.0.0.1:4328/ko/knowledge/)에서 학문 또는 개념을 고릅니다. 검토 예제의 [LEVEL 9 개념](http://127.0.0.1:4328/ko/knowledge/?id=concept%3Aknowledge-level-9&rev=1)에서 선수 지식을 탐색하고 목표로 선택할 수 있습니다. 개인 학습 경로를 생성한 뒤 저장하거나 DEV-11 학습 계획에서 31일 일정을 확인할 수 있습니다. `pnpm build`의 제품 경로에는 공개 승인 현황이 표시됩니다.

[등록·선수 관계·Local-first 저장 계약](docs/knowledge/architecture.md) · [합성 규모 실측](docs/knowledge/performance.md) · [DEV-12 보고서](docs/dev-12-report.md)

## DEV-13~14 선택 계정과 동기화

[계정과 이전 계약](docs/account.md)과 [Worker·D1 동기화 계약](docs/sync.md)을 참고하세요. 합성 계정 검토는 로컬 채점 검토 서버의 `/ko/login/`에서 실행할 수 있습니다. [DEV-14 보고서](docs/dev-14-report.md)

## DEV-15 오프라인 학습과 대규모 백업

`/ko/offline/`에서 오프라인 접근을 준비하고 승인된 자료를 선택해 저장할 수 있습니다. 기기 기록은 조각별로 검증하는 `.pebackup`으로 저장하고, 미리보기와 확인을 거쳐 복원합니다. 기존 JSONL 가져오기와 내보내기는 학습방에서 계속 제공됩니다. 제품의 정식 자료 목록은 현재 비어 있으며 로컬 채점 검토 서버는 합성 다운로드를 제공합니다. [사용·다운로드·복원 계약](docs/offline.md) · [DEV-15 검증 보고서](docs/dev-15-report.md)

## DEV-16 교재·문제은행 검색

`/ko/search/?library=1`에서 학습 자료를 검색합니다. 검색어, 자료 언어, 교육과정과 개정을 URL로 공유할 수 있으며 오프라인에서는 내려받은 교재·문제만 검색합니다. 로컬 `grading` 검토 서버에서 합성 릴리스를 시험할 수 있습니다. [검색 및 분할 색인 계약](docs/search.md) · [DEV-16 실측](docs/dev-16-report.md)

## DEV-17 가상 실험실과 실습

`pnpm build:grading-review`와 `pnpm preview:grading`으로 `/en/laboratory/` 또는 `/ko/laboratory/`에서 합성 실습을 검토합니다. 학습 조건을 바꾸고 결과를 비교하거나 기기 노트, 북마크, 학습 계획에 기록할 수 있습니다. 선택 다운로드를 완료한 실습은 오프라인에서 실행됩니다. 제품 실험실에는 정식 공개 상태가 표시됩니다. [실습 모델 및 등록 계약](docs/laboratory.md) · [DEV-17 실측과 검증](docs/dev-17-report.md)

## DEV-18 국가별 교육과정과 시험

`/ko/curricula/`에서 두 지역 또는 개정을 비교하고 `/ko/exams/`에서 시험 구조와 채점 정책을 확인합니다. 검토 서버에서는 한국·일본·뉴질랜드, 캐나다 퀘벡 및 국제 공통 합성 개정을 선택할 수 있습니다. 제품은 검토·권리·공개 승인을 받은 개정만 표시합니다. [교육과정 계약과 공식 출처](docs/education.md) · [DEV-18 검증 및 실측](docs/dev-18-report.md)

## DEV-19 교육 자료 인쇄 편집실

검토 서버의 `/ko/teachers/print/`에서 합성 교과서·학생용 시험지·공개 연습 정답지를 개정별로 구성할 수 있습니다. 미리보기에서 인쇄나 PDF 저장을 선택합니다. [편집·권리·오프라인 계약](docs/printing.md) · [검증 및 실측](docs/dev-19-report.md)

## DEV-20 콘텐츠 편집실

로컬 검토 서버에서 합성 편집 계정으로 로그인한 뒤 `/en/admin/`에서 초안 등록, 개정 비교, 분야·언어·권리 검토, 승인, 후보 확인과 롤백을 검토합니다. [사용 및 권한 계약](docs/editorial.md) · [검증 및 실측](docs/dev-20-report.md)

## DEV-21 교육 자료 제작

배치 01~31의 실제 원고 등록으로 초기 22개 분야와 LEVEL 0~9에 독립 문제 1,000개, 단원 92개, 풀이 예제 241개를 확보했습니다. 분야 선정은 실제 등록량, 학습 수준·하위 분야·지역별 범위, 선수 개념을 대조해 자동으로 진행했습니다. 배치 32는 기존 19문항의 그림 참조 개정이며 신규 문항은 없습니다. 전체 학습 개정 6,099개가 독립 검토 대기이고 정식 승인·공개 수는 0개입니다. 초기 목표에 도달해 DEV-21 신규 제작을 종료했습니다. [초기 목표 완료 및 인계 보고서](docs/dev-21-initial-1000-report.md) · [전 학문 제작 현황](docs/content/production.md) · [배치 01](docs/dev-21-report.md) · [배치 02](docs/dev-21-batch-02-report.md) · [배치 03](docs/dev-21-batch-03-report.md) · [배치 04](docs/dev-21-batch-04-report.md) · [배치 05~06](docs/dev-21-continuous-05-06-report.md) · [배치 07~08](docs/dev-21-continuous-07-08-report.md) · [배치 09~10](docs/dev-21-continuous-09-10-report.md) · [배치 11~14](docs/dev-21-continuous-11-14-report.md) · [배치 15~18](docs/dev-21-continuous-15-18-report.md) · [배치 19~22](docs/dev-21-continuous-19-22-report.md) · [배치 23~26](docs/dev-21-continuous-23-26-report.md)

## DEV-22 다국어 검증과 번역 후보

공통 UI 749개 키와 8개 후속 영역 511개 키를 사전으로 관리합니다. 한국어와 영어 제품 UI를 유지하며 일본어 번역을 작성·교정한 로컬 검토 후보로 제공하고 나머지 초기 언어 후보의 폴백 상태를 기록했습니다. 독립 문제 1,000개를 유지하며 기존 번역 후보 84개를 대조하고 35개 수정 개정과 17개 신규 후보를 로컬 편집실에 등록했습니다. 정식 승인 및 공개는 대기입니다. [다국어 구현 계약](docs/localization/dev-22-contract.md) · [33개 언어 지원 대장](docs/localization/dev-22-language-audit.md) · [DEV-22 검증 결과](docs/dev-22-report.md)

## DEV-23 출시 전 통합 검증

기존 실제 학습 자료를 보호하며 합성 장기 규모의 발행·문제은행·검색·채점, 기기 내 기록 및 복구, 계정 동기화, 다국어, 반응형 접근성과 무료 운영 용량을 검증합니다. 대량 색인 페이지 입력과 전체 백업 복원을 개선하고 정적 출력에 Free 파일 예산 검사를 추가했습니다. 결과 및 운영 전 제한사항은 [DEV-23 보고서](docs/dev-23-report.md)와 [재현 절차](docs/integration-validation.md)에 기록합니다. 베타와 공개 운영 환경은 별도 사용자 지시에 따릅니다.

## DEV-24 제한 베타 준비

설정에서 베타 참여, 로컬 오류 진단 동의, 철회, 진단 삭제 및 내보내기를 지원합니다. 비회원 학습을 계속 제공하며 시험 채널에서 발행·검색·채점·해시 묶음·롤백과 무료 용량을 검증합니다. [베타 계약](docs/beta.md)과 [DEV-24 보고서](docs/dev-24-report.md)에서 검증 범위와 DEV-25 운영 승인 조건을 확인할 수 있습니다.

## DEV-25 운영 환경 검증 및 출시 준비

지정 Cloudflare 계정의 읽기 전용 확인, 로컬 운영 Worker 라우팅·정적 후보 해시 검증, 묶음 최적화와 철회·복구 경로를 검증합니다. [운영 승인과 장애 대응](docs/production-readiness.md)과 [DEV-25 보고서](docs/dev-25-report.md)에 실제 확인 범위, 무료 운영 모델 및 정식 공개 전 승인 상태를 기록합니다.

DEV-26의 지정 Free 계정 읽기·신규 격리 Worker/D1·실제 정적 제공 및 접근 제한 검증과 자원 정리 결과는 [DEV-26 보고서](docs/dev-26-report.md) 및 [격리 운영 절차](docs/isolated-production.md)에 기록했다. 실제 운영 쓰기 동기화, 갱신·철회·롤백 및 정식 공개는 후속 승인·검증 대기다.

DEV-27은 [Free/Paid 운영 프로필 및 비용 추정](docs/operations-profiles.md), 영속 요청 예산 보호, 신규 승인된 격리 실증 및 자원 정리를 완료했다. 실제 Google 인증 콜백 실패와 후속 출시 승인 조건은 [DEV-27 보고서](docs/dev-27-report.md)를 참고한다.

DEV-28은 Cloudflare 호환 설정에 따른 Google 토큰 교환 오류를 수정하고 승인된 격리 환경에서 실제 로그인·재로그인·세션 유지·로그아웃과 합성 기록 동기화를 검증했다. 새 인증 시각 증명이 필요한 계정 전체 철회와 삭제, 정식 공개는 조건으로 남는다. [DEV-28 보고서](docs/dev-28-report.md).

DEV-29는 Google 일반 로그인에 선택적 Passkey 민감 작업 검증을 연결했다. 지정 격리 환경에서 실제 장치 등록·전체 세션 철회·계정 삭제 API·D1 물리 정리·기기 기록 보존과 재가입을 확인했다. [계정과 복구 계약](docs/account.md#dev-29-추가-인증) · [DEV-29 보고서](docs/dev-29-report.md). 운영 인증 활성화와 정식 공개는 별도 승인 게이트다.

## DEV-30 초기 콘텐츠 품질 검토

[DEV-30 검토 보고서](docs/dev-30-report.md)와 [집계 대장](docs/content/quality-review-ledger.json)에 22개 분야, 독립 문항 1,000개 전수 재검산 및 정확 개정 검토, 현재 원본·번역·교육과정 후보, 설명·예제·미디어·실습 직접 검토 및 출처·권리 상태를 기록했다. 정식 공개 전 독립 검토와 권리·발행 승인 절차를 유지한다.

## DEV-31 정식 출시 전 검증

[DEV-31 보고서](docs/dev-31-report.md), [출시 차단 대장](docs/release-readiness-ledger.md), [계정 복구와 삭제 원장 운영 계약](docs/release-recovery.md) 및 [정책 문안](docs/release-policy.md)에 실제 복수 Google 세션·Passkey·삭제 및 D1 Time Travel 실증, 비공개 실제 콘텐츠 흐름과 Free CPU 측정을 기록했다. 기술 `READY_WITH_LIMITATIONS`, 정식 출시 `RELEASE_BLOCKED`. 실제 콘텐츠의 독립 전문·언어·권리 및 공개 승인, 운영 지역·주소 및 개인정보 보호 절차를 확정해야 한다. 기본 제품 후보는 미승인 자료가 제외되고 검색 엔진의 색인을 제한한다. 실제 배포는 별도 사용자 승인 대상이다.

## DEV-32 출시 준비

[개발 보고서](docs/dev-32-report.md) · [출시 차단 대장](docs/release-readiness-ledger.md) · [초기 공개 구조 후보](docs/release-initial-manifest.json) · [RELEASE-01 배포 계획](docs/release-01-deployment-plan.md). 전 세계 대상 일본 우선, 향후 도메인 구매 계획. 비회원 무료 정적 프로필의 구조와 정확 개정의 공개 빌드를 검증했다. 실제 승인된 교육 자료 0개 및 정책·공개 주소가 미확정인 상태이므로 정식 공개는 RELEASE_BLOCKED다. 실제 학습 자료 및 검토 대장은 비공개 프로젝트 저장소에 보존한다. 운영 배포·유료 전환·광고 활성화는 각각 승인 후 진행한다.

## RELEASE-01A

[초기 공개 준비 보고서](docs/release-01a-report.md) · [선정 대장](docs/content/release-01a-candidate-ledger.json) · [RELEASE-01B 배포 절차](docs/release-01-deployment-plan.md). 기존 실제 독립 문제 1,000개 및 디자인을 보존했으며 일본어 번역 후보 62개를 추가했다. 미승인 원고와 정확 권리·검토 자료는 프로젝트 내부 비공개 저장소에서 관리한다. 실제 공개 가능한 승인 자료 및 정식 배포 승인은 대기 상태다.

## 현재 교육 콘텐츠 제작 우선순위

초기 정식 서비스 목표 언어는 한국어·일본어·영어입니다. 현재 제품 UI는 기존 게이트에 따라 한국어·영어를 활성화하고 일본어는 독립 검토 대기로 관리합니다. 기존 33개 언어 자료는 유지하며 나머지 언어의 대규모 신규 콘텐츠 번역 작업은 보류합니다. 50만 고유 문제 및 150만 언어별 버전의 실제 제작 수량은 [제작 진행 대장](docs/content/tri-language-production-progress.json)에서 확인하며 독립 검토·발행 및 실제 정식 출시는 차단 상태입니다.
