# 프로젝트 요구사항 추적표

기준은 [제품 요구사항 v1.2](../design/baseline-01c/docs/PROJECT-REQUIREMENTS.md), [디자인 명세](../design/baseline-01c/docs/DESIGN-SPEC.md)와 DEV-00 지시서 0–18절이다. [기계 검증용 매핑](requirements-trace.json)은 기준 요구사항의 여덟 섹션과 DEV-00의 열아홉 섹션을 근거 문서와 연결한다.

| v1.2 영역           | DEV-00 근거                                                                                      | 구현 및 승인                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 목표                | [개발 규칙](../AGENTS.md), [콘텐츠 품질](content-quality.md), [개인정보](privacy.md)             | 무료·선택 로그인·교육기관 원칙 채택. 광고 연동 및 라이선스 승인 대기     |
| 초기 설계 범위      | [콘텐츠 데이터 모델](content-model.md), [22개 데이터 분류](../content/foundation/registry.json)  | 초기 목록, 10단계와 신규 분류 경로 설계. 데이터 추가 부정·정상 사례 검증 |
| 언어 및 지역        | [지역 및 언어 설계](localization.md)                                                             | 독립 상태·권역·시점 모델 설계. 합성 설정 검증, 실제 번역 후속            |
| 학습 및 기능        | 제품 기능 추적표와 [상세 로드맵](roadmap.md)                                                     | 전체 기능 후속 단계로 추적                                               |
| 데이터 및 무료 운영 | [시스템](architecture.md), [사용량](free-operations.md), [보안](security.md)                     | 공식 한도 검토, 모의 계산, 운영 실측 UNVERIFIED                          |
| 확장과 검증         | [데이터 모델](content-model.md), [확장성](scale.md), [품질관리](content-quality.md)              | 공개 상태·ID·참조 최소 계약 검증, 실데이터·부하 검증 후속                |
| 개발 및 완료 규칙   | [테스트](testing.md), [Foundation CI](../.github/workflows/foundation.yml), [로드맵](roadmap.md) | DEV-00 품질 게이트 구축, 후속 단계별 검증·병합                           |

## 제품 기능 추적

| v1.2 요구                                                                                                  | 디자인 화면  | 후속 단계          |
| ---------------------------------------------------------------------------------------------------------- | ------------ | ------------------ |
| 통합 탐색·22개 분야·세부 학문·과정·공통 개념, 필터                                                         | 01–06, 14    | 02–06, 16, 21      |
| 쉬운/기본/전문 설명, 증명, 이미지, 수식, 지도, 목표, 선수지식                                              | 04–06, 15    | 03, 05–06, 12      |
| 객관·주관·수식 동치·단위·배열·빈칸·연결·이미지·그래프·코드·청해·증명·실험, 무작위 문제·채점·힌트·오답 해설 | 07–08, 21–22 | 07–08, 11, 17–18   |
| 2D·3D 실험 및 검증된 외부 학습 도구                                                                        | 09–10        | 06, 17, 23         |
| 외국어, 이중 언어, 다국어 사전, 국가 비교, 교육과정 및 시험                                                | 11–13, 21–24 | 04, 11, 16, 18, 22 |
| 비회원 기록, 기록 통계·캘린더·목표·노트·북마크, 오답·암기·복습, 진단·학습계획                              | 16–22        | 09–12              |
| 선택 로그인, 독립 설정, 로컬 백업·오프라인, 데이터 동기화와 충돌·복구                                      | 23–26, 34    | 04, 09, 13–15      |
| 교육기관 프린트·PDF·시험지·정답지·과제 공유, 교실 원격 관리 및 외부 전문 참여 검토                         | 27–28        | 19, 20, 23         |
| 콘텐츠·번역·검토·공개·권리·관리 및 롤백                                                                    | 29–34        | 03, 20–25          |

## 승인 시안과 구현 범위 차이

| 차이                                                                                         | 적용 원칙                                                                                                                    |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 승인 홈의 25개 예시 과정 대비 확장 홈의 대표 과정 6개                                        | 승인 홈 원본과 승인된 목록 정보 밀도를 보존한다. 출시 자료 수·과정·분류는 시안의 예시 개수로 제한하지 않는다.                |
| 시안의 레벨 필터와 v1.2의 공통 10단계 및 독립 레벨                                           | 제품 요구사항의 LEVEL 0–9 및 독립 시험·언어·지역 레벨을 개발 자료로 적용한다. 필터 UI 연결은 DEV-02~04에서 검증한다.         |
| 화면 10의 3D 문구와 실제 2D 표시                                                             | 화면을 검토 기준으로 보존한다. 접근 가능한 2D와 실제 3D 필요 조건을 DEV-17에서 각각 시험한다.                                |
| 화면 24의 예시 설정과 독립 상태 전체                                                         | 언어 4가지, 국가·지역·과정·연도 4가지 필드를 독립 모델로 유지한다. 실제 번역·교육과정은 후속 검토한다.                       |
| 34개 확장 화면은 예시이며 인증·상태·오류·접근성·세부 문제 유형·검색을 완전하게 시연하지 않음 | 기준 시안은 유지하고 후속 DEV의 요구사항과 테스트를 그대로 적용한다. 화면별 추가 검토 및 제안의 승인 여부를 별도로 기록한다. |
| 광고 배치의 예시 렌더링                                                                      | 어린이·시험 중·수업·인쇄·관리 등 상황별 금지 규칙을 실제 상태에서 우선 적용한다.                                             |

DEV-00 범위에서 추적이 없는 v1.2 섹션은 없다. 추적은 후속 기능의 구현이나 사용자 승인에 해당하지 않는다.

## DEV-01 요구사항 추적

| 지시 절                               | 결과 근거                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 0–2 시작·기준·디자인 원칙             | [시각 비교](design-system/comparison.md), `pnpm check:repository`, 기존 승인 파일 보존                                     |
| 3–8 토큰·테마·조판·레이아웃·탐색·구성 | [공통 패키지 명세와 카탈로그](design-system/README.md), [로컬 갤러리](../apps/web/src/review/Gallery.astro)                |
| 9 화면별 매핑                         | [34개 화면, 136개 원본 참조](design-system/screen-map.md)                                                                  |
| 10–11 광고·반응형·접근성              | [검증 매트릭스](design-system/verification.md), [광고 및 분류 정책](../packages/design-system/src/layout.ts)               |
| 12 SVG 공지                           | [보안 검토](design-system/security.md)                                                                                     |
| 13–15 검토 UI·디자인 비교·성능        | [대표 렌더링](design-system/comparison.md), [성능](design-system/performance.md), 정적 검토 빌드 분리                      |
| 16–18 테스트·문서·완료 조건           | [DEV-01 보고서](dev-01-report.md), [Foundation CI](../.github/workflows/foundation.yml)                                    |
| 19–20 GitHub·최종 보고                | 작업 브랜치 검증, main 대상 PR, 병합 전후 Foundation CI 및 clean checkout 결과                                             |
| 영구 계정 제한                        | [AGENTS.md](../AGENTS.md), [Cloudflare 계정 계약](cloudflare-account.md), [실패 폐쇄 가드](../tools/cloudflare-account.ts) |

## DEV-02 제품 탐색 추적

[지시서 0–25절의 검증 가능한 추적표](web/requirements-trace.json)는 [정적 제품 경로와 데이터 계약](web/navigation.md), [34개 화면 상태](web/screen-status.md), [비공개 자료 제외와 테스트](web/verification.md), [디자인 비교](web/comparison.md) 및 [실측·최종 보고](dev-02-report.md)로 연결한다. v1.2 원본과 DEV-00/01의 추적 항목은 유지한다. 과정 상세는 개설 준비용 공개 개요이며 정식 학습 콘텐츠와 개정 엔진의 구현은 DEV-03 이후 단계에 남긴다.

## DEV-03 콘텐츠 엔진과 최초 언어 추적

[0–28절 및 10-A 기계 검증 매핑](content/requirements-trace.json)은 [등록](content/engine.md), [스키마](content/schema.md), [공개 및 롤백](content/release.md), [규모 실측](content/scale.md) 및 [완료 보고](dev-03-report.md)를 연결한다. 접속 국가 기반 언어 설정은 DEV-03에서 국가 매핑과 우선순위를 검증하고 DEV-04에서 최초 UI 적용과 직접 선택 영속화를 연결한다. 운영 Cloudflare 국가 정보는 승인된 환경에서 검증한다.

## DEV-04 다국어 및 접속 국가 설정

[33개 구현 절 추적표](localization/requirements-trace.json), [구현 명세](localization/implementation.md), [DEV-04 보고서](dev-04-report.md)에 최초 방문, 설정 독립성, 정적 URL, 번역 공개 경계와 성능 실측을 기록한다.

## DEV-05 공통 교과서와 영구 요구사항

[DEV-05의 0–37절과 영구 요구사항 1–14절](learning/requirements-trace.json)을 [렌더러·경로·공개 경계](learning/architecture.md), [개정 및 풀이 작성](learning/writing.md), [화면·접근성·보안](learning/verification.md), [성능 실측](learning/performance.md), [완료 보고](dev-05-report.md)로 추적한다.

전 학문 지속 확장, 단계별 풀이 예제 50만 건, 독립 생성 규칙 1만 건 및 독립 문제 200만 건은 장기 설계 목표다. 독립 원본·번역·변형·검토·공개는 별도 집계한다. DEV-05의 단계별 예제와 렌더링을 바탕으로 DEV-07~08 문제·생성·채점, DEV-09~12 맞춤형 문제, DEV-16~23 검색·실습·시험·제작·등록·번역·규모를 단계별로 검증한다. [전 학문 영구 요구사항](content/all-disciplines.md) · [상세 로드맵](roadmap.md)

일본어를 포함한 검토 대기 31개 UI 언어는 DEV-22 및 공개 출시 게이트에서 사람의 언어 검토, 화면 검증 및 활성화 승인 여부를 확인한다. UI 활성화와 교재 번역 공개 승인은 독립이다. [출시 게이트](roadmap.md)

## DEV-06 전 학문 미디어

| 요구 범위         | 구현 및 검증 근거                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| 3–6, 17–18, 21–23 | 기존 스냅숏·개정·권리, 공유 미디어, 22개 학문 및 추가 학문 합성 검토, 제품·검토 분리. [엔진 계약](media/engine.md) |
| 7–16, 24–25       | MathML 및 원문, 래스터·음성·도형·차트·지도·연대표·코드·언어 학습, 인쇄와 대안. [보고서](dev-06-report.md)          |
| 19–20, 30         | 호환 SVG 공지 재검토, 구조화 도형, 파일·크기·해시·디코딩 검증과 부정 단언. [보안](design-system/security.md)       |
| 26–29             | 미디어 중복 제거·릴리스 스냅숏, 정적 운영과 자원 실측, Cloudflare 미사용. [운영 계약](media/engine.md)             |
| 31–37             | Cloud Linux 브라우저·접근성·회귀·디자인 비교, 필수 검증 및 후속 경계. [보고서](dev-06-report.md)                   |

## DEV-07 문제은행과 로컬 출제

| 요청 범위          | 구현 근거                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 3–11, 16–17, 23–26 | 공통 콘텐츠 ID와 정확한 개정, 문제 유형, 국가·시험·번역, 분리 집계 및 편집 검증. [엔진 계약](questions/engine.md)                 |
| 12–15, 18–22       | 데이터 기반 규칙, 재현 키, 실제 출제 및 임시 답안·제출, 채점 연결 계약, 미디어. [출제·세션](questions/engine.md#자동-생성과-세션) |
| 27–32, 34–35       | 분할 색인, 공개 및 검토 분리, 합성 실측, 보안·무료 운영 한계. [검증 보고서](dev-07-report.md)                                     |
| 33, 36–40          | DESIGN-01C 기반 실제 연습 화면과 접근성, 기존 검사 및 후속 범위. [검증 보고서](dev-07-report.md)                                  |

## DEV-08 자동 채점과 단계별 풀이

| 요청 범위  | 구현 및 검증 근거                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0–4, 34–37 | Cloud Linux·버전·디자인·접근성·보안 게이트와 기존 테스트. [검증 보고서](dev-08-report.md) · [디자인 비교](grading/comparison.md)                |
| 5–17       | 등록, 정확 개정, 상태, 텍스트·수치·기호·구조화·생성, 루브릭 및 전 학문 표본. [평가 계약](grading/engine.md)                                     |
| 18–27      | 국가·지역·시험·연도 독립, 유효기간, 단계별·대체 풀이, 제출, 세션 합계와 재채점. [평가 계약](grading/engine.md)                                  |
| 28–33      | 학습 수준·언어, 합성 정확성·규모·자원 실측, Local-first 및 승인 경계. [검증 보고서](dev-08-report.md)                                           |
| 38–41      | 사용·등록 및 후속 연계 문서, 산출물 검증과 GitHub 결과. [채점기 확장](grading/engine.md#채점기-확장과-소비자) · [완료 보고서](dev-08-report.md) |

## DEV-09 비회원 학습 기록

DEV-09의 [0–41절 검증 추적표](progress/requirements-trace.json)를 [IndexedDB 및 데이터 계약](progress/architecture.md), [백업·사용](progress/data.md), [성능](progress/performance.md), [접근성 및 보안](progress/verification.md), [보고서](dev-09-report.md)에 연결한다.

## DEV-10 오답 노트와 복습

[0–45절 검증 추적표](review/requirements-trace.json)를 [오답·일정·저장 및 보안 계약](review/architecture.md), [성능과 백업 경계](review/performance.md), [DESIGN-01C 비교](review/verification.md), [완료 보고서](dev-10-report.md)에 연결한다. DEV-15의 분할 백업, 스트리밍 또는 청크 복원, 메모리 제한, 진행률, 안전한 중단·재개, 저사양 모바일, 전체 기록 완전 복원을 검증 항목으로 등록한다.

## DEV-11 학습 계획·진단·모의시험

[0–51절 추적표](planning/requirements-trace.json)는 [계획·적응형 진단·데이터 보호](planning/architecture.md), [평가·타이머·보호 경계](planning/exams.md), [DESIGN-01C 비교와 검증](planning/verification.md), [DEV-11 상태](dev-11-report.md)를 연결한다. DEV-12의 지식 관계, DEV-13/14의 인증 및 계정 동기화, DEV-15의 오프라인과 분할 백업, DEV-18의 공식 국가별 시험을 후속으로 유지한다.

## DEV-12 지식 지도와 개인 학습 경로

| 명세 범위          | 검증 위치                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 0–10, 26–32, 36–38 | [등록·공개 투영·지역 정책·정적 색인](knowledge/architecture.md) · [단위 검사](../tests/unit/knowledge.test.ts)          |
| 11–25, 33–35       | [텍스트·시각 지도·개인 경로·학습 계획](knowledge/architecture.md) · [브라우저 검사](../tests/browser/knowledge.spec.ts) |
| 39–45              | [그래프와 DEV-11 성능](knowledge/performance.md) · [검증 보고](dev-12-report.md)                                        |
| 46–54              | [공개 경계 검사](../tests/browser/knowledge-public.spec.ts) · [결과 및 미검증 조건](dev-12-report.md)                   |

## DEV-15 PWA·오프라인·백업

| 절         | 구현 및 검증                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–2, 15–19 | [작업 환경, 성능, 검증, 저장공간 및 한계](dev-15-report.md)                                                                                                |
| 3–7, 11–14 | [PWA와 다운로드 계약](offline.md) · [공개 브라우저 검사](../tests/browser/offline-public.spec.ts) · [검토 브라우저 검사](../tests/browser/offline.spec.ts) |
| 8–9        | [분할 백업 형식 및 원자적 복원](offline.md#대규모-백업과-복원) · [계약 검사](../tests/unit/offline-archive.test.ts)                                        |
| 10         | [기존 계정 동의와 동기화](sync.md) · [오프라인 재접속 검사](../tests/browser/sync.spec.ts)                                                                 |

## DEV-16 교재·문제은행 검색

- 1–2, 11–14, 16–18 · [환경·규모·성능·회귀·운영 검증](dev-16-report.md)
- 3–5, 8–10, 15 · [검색·언어·오프라인 계약](search.md) · [브라우저 검사](../tests/browser/material-search.spec.ts)
- 6–7, 13 · [색인 검증·갱신·롤백](search.md#색인과-승인-경계) · [단위 검사](../tests/unit/material-search.test.ts)

## DEV-17 가상 실험·실습

- 1–2, 16–21 · [환경·저장공간·실측·검증](dev-17-report.md)
- 3–11, 19 · [등록·실행·모델 및 LEVEL 계약](laboratory.md) · [수치·참조·오류 단위 검사](../tests/unit/laboratory.test.ts)
- 12–13, 16, 18 · [학습 기록·검색·다운로드](laboratory.md) · [브라우저 및 오프라인 검사](../tests/browser/laboratory.spec.ts) · [제품 공개 경계 검사](../tests/browser/laboratory-public.spec.ts)
- 14–15 · [외부 도구 검토](laboratory.md#외부-도구-검토) · [운영과 보안](dev-17-report.md#검증과-운영-경계)

## DEV-18 국가별 교육과정·시험

- 1–2, 15–19 · [환경·저장공간·성능·검증·운영](dev-18-report.md)
- 3–6, 9–10, 12, 14 · [등록·비교·출처 대장](education.md) · [개정과 공개 승인 단위 검사](../tests/unit/education.test.ts)
- 7–8, 11, 13, 16–17 · [시험·학습 기록·검색·오프라인](education.md) · [탐색, 연습시험 및 오프라인 브라우저 검사](../tests/browser/education.spec.ts) · [공개 경계 검사](../tests/browser/education-public.spec.ts)

## DEV-19 교육기관용 편집·인쇄·PDF

- 1–2, 10–11, 13–14 · [작업 환경, 저장공간, 운영 및 검증](dev-19-report.md)
- 3–9, 12 · [편집, 개정 보존, 인쇄 및 공개 경계](printing.md)
- 5–8, 11 · [시드·배점 단위 검사](../tests/unit/printing.test.ts) · [브라우저와 오프라인 검사](../tests/browser/printing.spec.ts) · [제품 경계 검사](../tests/browser/printing-public.spec.ts) · [Chromium PDF 재열기 실측](../tools/measure-printing.mjs)

## DEV-20 콘텐츠 편집과 발행 관리

- 3–8, 11–12 · [개정, 배치, 권한과 통계](editorial.md) · [편집실 브라우저 계약](../tests/browser/editorial.spec.ts) · [발행과 권한 단위 검사](../tests/unit/editorial.test.ts)
- 9–10, 13–14 · [후보, 복구, 감사 및 운영 범위](editorial.md#후보와-복구) · [제품 경계 검사](../tests/browser/editorial-public.spec.ts)
- 1–2, 15–18 · [환경·실측·회귀·운영 결과](dev-20-report.md) · [합성 규모 측정 코드](../tools/editorial-scale.ts)

## DEV-21 전 학문 교육 자료 제작

- 2–10 · [전 학문 제작 현황·국가별 근거·원고 품질](content/production.md) · [배치 01 작성 수량](dev-21-report.md)
- 11–13, 16 · [등록·재개·권리 계약](content/production.md#배치-등록과-재개) · [로컬 실무 검증](../tools/check-production.ts) · [검증과 미검토 범위](dev-21-report.md#검사와-남은-검토)
- 배치 02 · [물리학·지구과학 원고 수량, 검산, 로컬 등록과 공개 차단](dev-21-batch-02-report.md) · [출처와 교육과정 개정 근거](content/production.md#배치-02-교육과정-근거와-로컬-원고)
- 배치 03 · [화학·생명과학 원고 수량, 모형·표본 판단, 기존 배치 보존과 합산 중복 검증](dev-21-batch-03-report.md) · [공식 교육과정 후보](content/production.md#배치-03-교육과정-근거와-로컬-원고)
- 배치 04 · [우주과학·공학 원고 수량, 방향·위상·평형 검산, 그림과 오프라인 실습 검증](dev-21-batch-04-report.md) · [제작 현황](content/production.md#배치-04-출처와-로컬-원고)
- 배치 05~06 · [언어학·경제학·경영학·법학의 제작·등록 검증](dev-21-continuous-05-06-report.md) · [실제 편집실 개정 기반 자동 선정 및 재개](content/production.md#연속-제작-자동-선정과-체크포인트) · [계획과 목표](content/production-plan.json) · [제작 대장](content/production-ledger.json)
- 배치 07~08 · [의학·보건·생활교육·교육학·시험·자격증 원고 및 누적 초기 22개 분야 검증](dev-21-continuous-07-08-report.md) · [LEVEL 0–9 선수 관계 계획 및 지속 제작 대장](content/production-plan.json)
- 배치 09~10 · [수학·외국어·법학·의학·보건 하위 분야 확장, LEVEL 0·1·6 및 정확한 선수 개념 재사용](dev-21-continuous-09-10-report.md) · [자동 선정 대장](content/production-ledger.json)
- 배치 11~14 · [예술·물리학·생활교육·교육학·생명과학·우주과학·시험·자격증·통계학 원고 및 검산](dev-21-continuous-11-14-report.md) · [디스크 기반 누적 검증](../tools/production-comparison.ts) · [문자 유사도 후보 비교](../tools/check-production-similarity.ts) · [개정·중복 회귀](../tests/unit/production-comparison.test.ts)
- 배치 15~18 · [컴퓨터과학·화학·인문학·경영학·경제학·지구과학·언어학·공학 제작 및 등록 검증](dev-21-continuous-15-18-report.md) · [검토 요청 증분 처리 및 회귀](../tests/unit/editorial.test.ts) · [생성 규칙의 계산·재현·입력 검사](../tests/unit/questions.test.ts)
- 배치 19~22 · [14개 추가 단원·209개 독립 문항과 국내 교육과정 후보 등록·검증](dev-21-continuous-19-22-report.md) · [자동 선정 및 목표 추적](content/production.md#연속-제작-자동-선정과-체크포인트) · [실제 등록 대장](content/production-ledger.json). 초기 목표 1,000개 중 472개 등록, 독립 검토 및 공개 승인 대기.
- 배치 23~26 · [16개 추가 단원·226개 독립 문항과 LEVEL 8 학술 방법론 자료 등록·검증](dev-21-continuous-23-26-report.md) · [자동 선정 및 목표 추적](content/production.md#연속-제작-자동-선정과-체크포인트). 초기 목표 1,000개 중 698개 등록, 독립 검토 및 공개 승인 대기.
- 배치 27~32 · [초기 목표 1,000문항 완료 및 DEV-22 인계](dev-21-initial-1000-report.md). 302개 독립 문항 추가와 기존 19문항 개정(신규 문항 0개), 초기 22개 분야 및 LEVEL 0~9 등록, 실제 편집실의 최신 논리 ID·정확 개정·출처·권리 확인. 독립 전문·언어·권리 검토 및 공개 승인 대기이며 신규 문항 제작을 종료했다.
- 14–15, 17–18 · [배치 실측·장기 목표·다음 위치](dev-21-report.md#실측과-다음-배치)

## DEV-22 다국어 검증

- 1–6, 10–12 · [33개 언어 실측 대장](localization/dev-22-language-audit.md) · [공통 및 후속 UI 검증](../tools/check-localization.ts). 일본어 후보의 문구 작성·교정, 실제 제공 UI 2개, 나머지 후보 영어 폴백과 검토·활성화 제한.
- 7–9, 13–15 · [정확한 원문 개정·질문·풀이·검색·오프라인 계약](localization/dev-22-contract.md) · [스키마 검증](../packages/content-schema/src/translation.ts) · [권한 및 데이터 검증](../tests/unit/dev22-localization.test.ts).
- 16–23 · [실제 편집실·성능·검증·운영·인계 결과](dev-22-report.md) · [비공개 데이터 검증 도구](../tools/audit-localization.ts). 기존 교육과정 후보 7개 및 독립 문제 1,000개 유지, 번역 자체와 독립 검토·승인·공개 분리.

## DEV-23 통합 규모 및 기술 안정화

- 1–4, 19–23 · [실제 등록 자료 보존, 환경, 규모 및 보고](dev-23-report.md) · [단계별 재현 및 체크포인트](integration-validation.md).
- 5, 12, 17 · [분할 발행 실측](../tools/measure-release-partitions.ts) · [발행·참조·철회·정답 개정 통합 회귀](../tests/unit/material-search.test.ts) · [제품 정적 예산](../tools/check-product-build.mjs).
- 6 · [검색 실측](../tools/measure-search.ts) · [브라우저 검색](../tools/measure-search-browser.mjs) · [최대 은행 색인](../tools/measure-bank-catalog.ts) · [은행 브라우저](../tools/measure-bank-catalog-browser.mjs) · [대규모 페이지 입력 회귀](../tests/browser/questions.spec.ts).
- 7 · [혼합 평가 및 지연](../tools/measure-grading.ts) · [공통 평가·동시 제출](../tests/unit/planning.test.ts).
- 8, 15 · [오프라인 기록·복원](../tools/measure-offline.mjs) · [여러 조각 삭제표와 교체 원자성](../tests/unit/offline-archive.test.ts) · [기록 브라우저 회귀](../tests/browser/progress.spec.ts).
- 9–10 · [로컬 동시 사용자](../tools/measure-sync-load.ts) · [Free 비용 모형](free-operations.md#dev-23-재검토와-운영-범위) · [예산 단위 검사](../tests/unit/usage.test.ts).
- 11–12 · [보안 및 기존 SVG 공지](security.md) · [동기화 거부 회귀](../tests/unit/sync.test.ts) · [정확 개정·공개 범위](content/release.md).
- 13–16, 18 · [기존 세 브라우저 범위와 실환경 제한](dev-23-report.md) · [제품 브라우저 실측](../tools/measure-integration-browser.mjs) · [33개 언어 대장](localization/dev-22-language-audit.md).

## DEV-24 제한 베타 준비

- 3–6 · [참여·선택 진단·개인정보 계약](beta.md) · [진단 단위 검사](../tests/unit/beta.test.ts) · [제품 동의 브라우저 검사](../tests/browser/beta-public.spec.ts).
- 7, 12–15 · [사용자 흐름 및 접근성·성능 검사 결과](dev-24-report.md) · [브라우저 실측](../tools/measure-integration-browser.mjs).
- 8–9 · [정확 개정·철회·발행 리허설](../tests/unit/material-search.test.ts) · [정적 묶음 검증·롤백](../tests/unit/packed-assets.test.ts) · [파일 용량·브라우저 비교](../tools/measure-beta-packing.ts).
- 10–11 · [Free 모형](free-operations.md) · [동기화 보안 회귀](../tests/browser/sync.spec.ts) · [진단·대기 상태 검사](../tests/unit/beta.test.ts).
- 16–21 · [저장공간·검증·운영 인계](dev-24-report.md) · [DEV-25 승인 전 사항](beta.md#dev-25-승인-전-사항).

## DEV-25 운영 환경 검증 및 출시 준비

- 1–6, 18–24 · [계정 읽기 전용 결과, 실제 자료·무료 조건·출시 상태](dev-25-report.md) · [운영 단계별 승인과 복구](production-readiness.md).
- 7–9 · [실제 정적 후보 manifest](../tools/production-artifact.ts) · [분할 묶음 예산·브라우저 갱신 실측](../tools/measure-beta-packing.ts) · [원자 활성화·철회](../tests/unit/packed-assets.test.ts).
- 10–12 · [로컬 운영 Worker](../infrastructure/production-worker.ts) · [D1 검토](../tools/verify-sync-runtime.mjs) · [무료 추정](../tools/usage-model.ts) · [감속·재시도](../tests/unit/sync.test.ts).
- 13–17 · [보안·오프라인·접근성 실제 회귀와 잔여 검증](dev-25-report.md) · [운영 장애 대응](production-readiness.md#운영-장애-및-복구-리허설).

## DEV-26 격리 운영 실증

- 1–8 · [계정·Free 구독·자원 구성과 실제 정적 무결성](dev-26-report.md) · [격리 Worker 및 보안 경계](../infrastructure/isolated-worker.ts) · [직접 업로드 준비](../tools/prepare-isolated-validation.ts).
- 9–12, 17–18 · [실제 원격 계측과 남은 발행 검증](dev-26-report.md) · [시험 묶음 준비](../tools/prepare-isolated-review.ts) · [누적 요청 예산](../tools/isolation-budget.ts) · [무료 운영 보호 모형](../tools/usage-model.ts).
- 13–16, 19–25 · [격리 승인·합성 세션·개인정보·정리](isolated-production.md) · [실측 및 출시 게이트](dev-26-report.md).

## DEV-27 운영 검증과 Free/Paid 확장

- 4–5, 9–11, 18, 22 · [운영 프로필·공식 요금·비용·전환](operations-profiles.md) · [운영 정책 검사](../tests/unit/operations.test.ts) · [계산 도구](../tools/usage-model.ts).
- 6–8, 12–14, 23–25 · [격리 원장과 절차](isolated-production.md) · [원자적 예약 검사](../tests/unit/isolation-ledger.test.ts) · [실제 브라우저 요청 보호](../tools/verify-isolation-browser-guard.mjs).
- 15–17 · [정적 및 합성 동기화 실증 도구](../tools/verify-isolated-remote.ts) · [검색·문제·오프라인](../tools/measure-isolated-browser.mjs) · [갱신·철회·롤백](../tools/verify-isolated-release.mjs).
- 19–21, 26–29 · [DEV-27 검증 결과](dev-27-report.md) · [운영 승인 계약](production-readiness.md).

## DEV-28 Google OIDC 콜백 및 실제 인증 검증

- 1–8, 15–16 · [서버 진단](../infrastructure/account/diagnostics.ts) · [OIDC 호환성 및 검증](../infrastructure/account/oidc.ts) · [원자적인 D1 계정/세션](../infrastructure/sync/account-repository.ts) · [콜백 회귀](../tests/unit/account-callback.test.ts) · [workerd 검증](../tools/verify-oidc-runtime.mjs).
- 9–14, 19–21 · [격리 승인과 예산](isolated-production.md) · [실제 인증·동기화·재인증 및 정리 결과](dev-28-report.md). 실제 재인증 및 계정 삭제는 출시 차단 상태로 분리한다.
- 17–18, 22–26 · [회귀·기존 콘텐츠 보존 및 최종 출시 조건](dev-28-report.md) · [운영 준비](production-readiness.md).

## DEV-29 민감 작업 재인증

- 4–10, 16–17 · [Google 조건과 Passkey 계약](account.md#dev-29-추가-인증) · [검증 구현](../infrastructure/sync/account-security.ts) · [실제 서명 단위 검증](../tests/unit/passkey-security.test.ts) · [계정 브라우저 검증](../tests/browser/account.spec.ts).
- 11–15 · [D1 삭제 및 전체 철회](../infrastructure/sync/account-repository.ts) · [개인정보 보호](privacy.md) · [동기화 경계](sync.md).
- 18–29 · [격리 절차](isolated-production.md) · [Free/Paid 운영 추정](operations-profiles.md) · [DEV-29 보고서](dev-29-report.md).

## DEV-30 초기 콘텐츠 전수 검토 및 발행 후보

- 1–10, 23–27, 34 · [실제 독립 문항의 정확 개정 검토](dev-30-report.md) 및 [대장](content/quality-review-ledger.json) · [로컬 검토 도구](../tools/review-content-quality.ts).
- 11–22 · 등록 문제은행 채점, 실제 실습 및 생성 규칙 검증, 번역·교육과정 비교와 출처·권리 현황. [DEV-30 보고서](dev-30-report.md).
- 28–33, 35–40 · 비공개 색인 투영 및 실제 공개 차단, 기존 회귀와 공식 디자인 무결성 확인. 실제 교재·미디어 렌더링, 전체 제품 기능의 비공개 실증 잔량 및 출처·권리·독립 승인을 별도 추적한다.

## DEV-31 출시 준비

- 1–3, 38–41 · [차단 대장](release-readiness-ledger.md) · [실측·판정·인계 보고서](dev-31-report.md).
- 계정·복수 세션 및 복구·무로그인 삭제 · [개인정보 요청 API](../infrastructure/sync/privacy-requests.ts) · [별도 삭제 원장](../infrastructure/sync/deletion-journal.ts) · [복구 검증](../tests/unit/release-recovery.test.ts) · [계정 UI](../tests/browser/account.spec.ts) · [운영 복원 절차](release-recovery.md).
- Free 비용·격리 승인·실제 운영 범위 · [격리 계획과 예산](isolated-production.md) · [실제 결과](dev-31-report.md) · [운영 프로필](operations-profiles.md).
- 콘텐츠 출처·권리·독립 검토 및 초기 승인 · [출처 대조](content/dev-31-source-review.md) · [정확 개정 발행](content/release.md) · [대장](content/quality-review-ledger.json).
- 지역·미성년자·개인정보 및 이용 정책 · [공개 전 문안](release-policy.md) · [복구 및 개인정보 운영](release-recovery.md).
- 실제 콘텐츠 사용자 흐름·후보 해시·공개 차단·정적 링크·접근성·최종 회귀 · [DEV-31 보고서](dev-31-report.md) · [정적 후보 도구](../tools/production-artifact.ts) · [공개 제품 검사](../tools/check-product-build.mjs).

## DEV-32 추적

- 실제 콘텐츠 개정·학문·정답·해설·번역의 승인 및 권리 상태, 비공개 갱신·철회·롤백은 [정확 후보 대장](content/dev-32-candidate-ledger.json) 및 [결과](dev-32-report.md)로 추적한다. 1,000문제 보존, 실제 승인과 공개 0, 독립 검토 및 권리 게이트 유지.
- 무료 비회원 정적 배포 후보, 로그인 Free 및 Paid 운영 비용, 실제 CPU·D1·요청량은 [운영 프로필](operations-profiles.md)과 [출시 차단 대장](release-readiness-ledger.md)에 기록했다. 전용 계정 시험 자원만 삭제 확인, 정식 배포·광고·유료 전환 없음.
- 공개 정책, 일본 우선·실제 주소, 기기·접근성 검토 및 실제 공개 승인 조건은 [정책](release-policy.md), [RELEASE-01 계획](release-01-deployment-plan.md), [체크리스트](release-checklist.md)에 연결한다.

## RELEASE-01A 추적

- 실제 교육 자료 1,000문제·92개 과정/단원 보존, 일반 후보 909개 배치, 우선 단원 20문항, 일본어 62개 정확 초안 등록은 [선정 대장](content/release-01a-candidate-ledger.json)과 [보고서](release-01a-report.md)에서 추적한다. 권리·독립 검토·정식 공개 승인 게이트를 그대로 적용한다.
- 비회원 게스트 학습의 실제/검토 텍스트 구분, Profile A 정적 후보 및 일본어 정책, 실제 기기 절차, Free 주소 후보는 [정책](release-policy.md), [배포계획](release-01-deployment-plan.md), [체크리스트](release-checklist.md)에서 추적한다.

## LOCALIZATION-QUALITY-01 추적

- 전체 33개 언어 후보와 지역 변형, UI 문맥·교육 표현 및 기존 승인 조건은 [현지화 품질 기준](localization/quality-standard.md), [용어 대장](../content/localization/terminology.json), [검토 및 미검증 범위 대장](localization/quality-01-audit.json)에 연결한다.
- 번역 키/변수/문자 및 용어 정합성, 화면 표시·RTL·확대·테마 검증은 [검증 도구](../tools/check-localization.ts), [문구 조사](../tools/audit-ui-localization.mjs), [다국어 렌더링](../tools/measure-localization-quality.mjs), [브라우저 검사](../tests/browser/localization.spec.ts)에 연결한다.
- 22개 학문과 LEVEL 0–9, 실제 콘텐츠 원전 대조 및 새 번역 개정 다섯 건, 출처·권리·공개 보존, 기존 출시 제한은 [보고서](localization-quality-01-report.md)에서 확인한다.

## LQ-02 UI 현지화 추적

- 33개 언어 전체의 완전한 8개 섹션 사전, 검토 범위 및 잔여 공통 키는 [진행 대장](../content/localization/quality-progress.json)과 [수량 대장](localization/quality-02-audit.json)에 유지한다. 모든 사전 키 및 저장·복원, 인쇄, 교육과정·계정·동기화 동작의 의미와 상태를 검토 후보로 기록했다.
- 문맥별 권장 용어·사용 제한·지역 차이, 자리표시자·기능 리터럴 보존, 체크포인트 해시, RTL·밝은/어두운 테마·확대는 [품질 기준](localization/quality-standard.md), [자동 검사](../tools/check-localization.ts), [정확한 검토 감사](../tools/audit-localization-progress.mjs)와 [보고서](localization-quality-02-report.md)에 연결한다.
- DESIGN-01C 및 기존 콘텐츠·개정·공개 경계, `RELEASE_BLOCKED`와 월 0엔 운영 원칙은 이전 승인 조건과 함께 유지한다.

## LQ-02E UI 현지화 추적

- 33개 언어의 추가 Passkey·개인정보 요청·베타 섹션과 문제 풀이, 채점, 교재, 학습 기록, 과정 탐색 및 지역 적용 문구는 [검토 보고서](localization-quality-02e-report.md), [이전 기준 및 전체 범위 감사](localization/quality-02e-audit.json), [진행 대장](../content/localization/quality-progress.json)에 연결한다.
- 100개 문맥별 용어, 실제 언어 속성, 키·변수 검증 및 반복 가능한 렌더링 검증은 [용어 대장](../content/localization/terminology.json), [브라우저 테스트](../tests/browser/localization.spec.ts), [자동 검증](../tools/check-localization.ts)에 연결한다. 독립 언어 검토·법률 및 공개 승인과 미검토 키는 실제 기록에 맞게 대기 상태로 유지한다.

## LQ-02F UI 현지화 추적

- 복습·암기 카드, 학습 계획·평가, 개념 관계도의 289개 공통 키 × 33언어 직접 대조와 이전 검토 35,046개 슬롯의 보존은 [보고서](localization-quality-02f-report.md), [언어별 감사](localization/quality-02f-audit.json), [키별 진행 대장](../content/localization/quality-progress.json)에 기록한다.
- 112개 문맥별 용어, 날짜/시험 분야 입력 구분자, UI 제목·실제 클라이언트 사전·RTL·확대 및 기능 동작은 [용어 대장](../content/localization/terminology.json), [자동 검증](../tools/check-localization.ts), [브라우저 테스트](../tests/browser/localization.spec.ts), [화면 결과](localization/quality-02f-render.json)에 연결한다. 전체 식별 사전의 내부 직접 검토 완료와 독립 언어 검토, 실제 콘텐츠 발행 및 운영 승인 상태는 별개다.

## LQ-03A 교육 콘텐츠 현지화 추적

- 정확 원본 개정·대상 언어·등록 후보·누락·원본 재검토 및 구조화 계약 공백은 [교육 현지화 대장](localization/quality-03a-audit.json)과 [재현 가능한 조사](../tools/audit-education-localization.ts)에 기록한다. 기존 내용, 독립 문제 ID와 개정 및 승인 절차를 보존한다.
- [신규 후보 검증](../packages/content-schema/src/education-localization.ts), [회귀 테스트](../tests/unit/education-localization.test.ts), [실제 비공개 문제·해설 렌더링 및 채점 비교](../tools/measure-education-localization.ts), [완료 보고서](localization-quality-03a-report.md)를 연결한다. 학문·언어별 후보 보유율, AI 직접 편집 범위, 독립 검토와 공개 승인 상태를 각각 관리한다.

## 초기 언어와 50만 문제 제작 정책 변경

- 최초 정식 서비스 및 신규 교육 자료의 우선 범위는 ko·ja·en이며 33언어 계약과 기존 자료를 유지한다. [정책](../content/localization/release-policy.json), [현지화 기준](localization/quality-standard.md), [공개 체크리스트](release-checklist.md).
- 누적 고유 문제·언어 버전·기존 보완·구조 검증·독립 검토 및 공개 승인 수를 별도로 기록한다. [제작 계약](content/tri-language-production.md), [진행 대장](content/tri-language-production-progress.json), [비공개 검증 도구](../tools/tri-language-questions.ts).
