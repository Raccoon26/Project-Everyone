# DEV-21 연속 제작 배치 15~18 보고서

2026-12-19, `E:\Project-Everyone`. 실제 등록 구간을 계속 진행했다. 배치 15~18 판정은 `READY_WITH_LIMITATIONS`다. 원고 검산·등록과 검토 요청을 완료했으며 독립 전문·언어·권리 및 의미 유사성 검토와 공개 승인 절차가 남아 있다. 장기 목표는 진행 중이다.

## 실제 신규 제작 및 등록

| 분야 및 정확한 단원 개정               | LEVEL | 개념 | 설명 | 독립 문제 | 풀이 | 생성 규칙 | 그림 | 실습 | 번역 |
| -------------------------------------- | ----: | ---: | ---: | --------: | ---: | --------: | ---: | ---: | ---: |
| 컴퓨터과학 `program-sequence-branch@1` |     2 |    2 |    4 |        10 |    3 |         1 |    1 |    1 |    1 |
| 화학 `mixture-classification@1`        |     2 |    2 |    4 |         9 |    3 |         1 |    1 |    1 |    1 |
| 인문학 `argument-premise-conclusion@1` |     4 |    2 |    4 |        10 |    3 |         0 |    1 |    1 |    1 |
| 경영학 `team-role-coordination@1`      |     4 |    2 |    4 |        10 |    3 |         0 |    1 |    1 |    1 |
| 경제학 `aggregate-price-index@1`       |     5 |    2 |    4 |        10 |    3 |         0 |    1 |    1 |    1 |
| 지구과학 `weather-record-patterns@1`   |     2 |    2 |    4 |        10 |    3 |         0 |    1 |    1 |    1 |
| 언어학 `speech-sound-contrast@1`       |     3 |    2 |    4 |        10 |    3 |         0 |    1 |    1 |    1 |
| 공학 `mechanism-motion-transfer@1`     |     3 |    2 |    4 |        10 |    3 |         1 |    1 |    1 |    1 |
| 합계                                   |       |   16 |   32 |        79 |   24 |         3 |    8 |    8 |    8 |

과정·단원 각 8개, 학습 레코드 정확 개정 504개(배치별 123·127·127·127)를 실제 편집실에 등록했다. 출처·권리 기록 각 513개를 함께 등록했다. 원고·정답·해설·DB는 `.content-store/dev21/batch-15/`부터 `batch-18/`까지 각 `registration.json`, `review-edition.md`, `review-notes.md`, 작성자 검산·그림 검증·등록 영수증과 함께 보존한다. 생성 규칙은 영어, 교재 원문은 한국어, 번역 8개는 영어 기본 설명이다. 생성 규칙과 실제 독립 문항·저장 변형 수를 별도로 기록했다.

## 검산 및 근거

- 컴퓨터과학은 순차 명령의 순서 차이, 비교 경계값, 현재 변수값 기반 분기, 조건이 주어지지 않았을 때의 결과를 확인했다. 화학은 혼합과 용해, 투명성과 구성 성분의 관계 및 크기 기반 체 분리의 가정과 한계를 확인했다. [잉글랜드 컴퓨팅 교육과정](https://www.gov.uk/government/publications/national-curriculum-in-england-computing-programmes-of-study/national-curriculum-in-england-computing-programmes-of-study) · [잉글랜드 과학 교육과정](https://www.gov.uk/government/publications/national-curriculum-in-england-science-programmes-of-study/national-curriculum-in-england-science-programmes-of-study) · [Science Learning Hub Chemicals everywhere](https://www.sciencelearn.org.nz/resources/363-chemicals-everywhere)
- 인문학은 진리값 네 경우를 열거하여 전제가 참이고 결론이 거짓인 조건 관계를 검토하고 논증의 타당성과 전제의 사실성을 구분했다. 논리적 필연 명제의 사례가 근거의 관련성 학습을 혼동시킬 수 있어 등록 전 확인 가능한 개장 시각의 예시로 수정했다. 경영학은 역할과 권한, 판본·의존 관계 및 실제 작업량을 대조했다. 병렬 과업 2시간·3시간에 후속 작업 1시간을 더한 시간은 4시간이다. [forall x: Calgary](https://forallx.openlogicproject.org/bookml/) · [Internet Encyclopedia of Philosophy](https://iep.utm.edu/val-snd/) · [GovS 002](https://www.gov.uk/government/publications/project-delivery-functional-standard) · [NI Department of Finance](https://www.finance-ni.gov.uk/articles/programme-and-project-management-communication) · [CMU Eberly Center](https://www.cmu.edu/teaching/designteach/design/instructionalstrategies/groupprojects/design.html)
- 경제학은 가상 품목 묶음의 기준 비용과 비교 비용, 지출 가중치, 지수점과 변화율을 별도로 계산했다. 지구과학은 오전 관측 그래프의 단위, 최고·최저·변화 방향, 시간 구간 강수량 합계 및 결측 표시를 확인했다. [일본 통계국 FAQ](https://www.stat.go.jp/library/faq/faq17/faq17a03.html) · [미국 BLS](https://www.bls.gov/cpi/factsheets/cpi-math-calculations.pdf) · [NOAA NCEI](https://www.ncei.noaa.gov/news/weather-vs-climate) · [Met Office](https://www.metoffice.gov.uk/research/library-and-archive/archive/daily-registers) · [잉글랜드 지리 교육과정](https://www.gov.uk/government/publications/national-curriculum-in-england-geography-programmes-of-study/national-curriculum-in-england-geography-programmes-of-study)
- 언어학은 음소 위치별 비교와 뜻 차이, 동음이의 관계 및 자료 범위를 검토했다. 공학은 바깥 맞물림 기어의 회전 방향과 톱니 수 관계, 단순 기어열 중간 기어, 실제 기계와 추상 모형의 한계를 검사했다. 그림의 방향 표현을 시계 방향으로 명료화했다. [Essentials of Linguistics 4.1](https://pressbooks.pub/essentialsoflinguistics/chapter/4-2-phonemes-and-contrast/) · [Essentials of Linguistics 3.1](https://pressbooks.pub/essentialsoflinguistics/chapter/3-2-broad-and-narrow-transcription/) · [OpenLearn 기어](https://www.open.edu/openlearn/mod/oucontent/view.php?id=3226&section=1.13) · [잉글랜드 설계·기술 교육과정](https://www.gov.uk/government/publications/national-curriculum-in-england-design-and-technology-programmes-of-study/national-curriculum-in-england-design-and-technology-programmes-of-study)

표기된 출처의 확인 날짜 및 근거 위치는 로컬 원고에 기록했다. 확인한 출처와 권리 허가는 구별한다. 자체 콘텐츠의 계획 라이선스는 승인 대기로 유지하며, 학년 및 국가별 공식 교육과정 연결은 확인 가능한 후보 형태로 관리한다. 일부 출처의 일 단위 발행일은 미확인이다. 등록 시 실제 독립 승인 기록은 작성하지 않았다.

| 배치 | 단일 선택 응답 | 복수 선택 집합 | 순서 순열 | 잘못된 순서 | 수치 응답 | 서술형 | 정상·오류 실습 입력 | 생성 사례 |
| ---: | -------------: | -------------: | --------: | ----------: | --------: | -----: | ------------------: | --------: |
|   15 |             44 |             32 |         6 |           1 |         9 |      2 |               6 / 6 |       256 |
|   16 |             52 |             32 |        48 |           2 |         3 |      2 |               6 / 6 |         0 |
|   17 |             36 |             32 |        24 |           1 |        18 |      2 |               6 / 6 |         0 |
|   18 |             48 |             32 |        24 |           1 |         9 |      2 |               6 / 6 |       128 |

생성 규칙 `conditional-update@1`, `sieve-opening@1`, `gear-train-motion@1`의 정답을 별도 계산·조건 검토하고 각각 128개 시드 재현성을 확인했다. 생성 결과 384개는 검사 사례로만 집계했다. 서술형 8개는 수동 확인 및 선택적 자기 평가용 해설을 제공하며 객관적 자동 점수에 합산하지 않는다.

Chromium 비공개 오프라인 미리보기에서 320·390·768·1200px 화면의 그림과 차트 8개 및 각 실습을 검증했다. 전체 가로 스크롤·잘림 0개, HTTP 요청 0개, 정상 카드 선택 및 결과 일치였다. 기존 184개부터 누적 263개까지 정확 서명·수치 추상화 서명 중복 0개다. 숫자 정규화 문자 trigram Jaccard(0.45) 비교 후보도 배치별 0개였다. 의미가 비슷한 서로 다른 문장까지 자동으로 완전히 찾아낸다고 판단할 수 없으며 독립적 의미 검토는 남아 있다.

## 누적 등록 및 다음 선정

| 지표      | 실제 누적 | 장기 목표 | 남은 수량 |
| --------- | --------: | --------: | --------: |
| 독립 문제 |       263 | 2,000,000 | 1,999,737 |
| 단원      |        42 |   100,000 |    99,958 |
| 풀이 예제 |        91 |   500,000 |   499,909 |
| 생성 규칙 |         4 |    10,000 |     9,996 |
| 실습      |        29 |     1,000 |       971 |

첫 50만 문항 구간의 잔량은 499,737개다. 과정 42개, 개념 80개, 설명 160개, 그림·차트 28개, 번역 31개, 저장된 생성 변형 0개, 학습 개정 1,898개 모두 IN_REVIEW이다. 승인 및 공개 개정은 0개다. LEVEL 0~9 단원 분포는 2, 5, 8, 9, 8, 7, 3, 0, 0, 0이며 상위 LEVEL은 선수 지식을 보강한 뒤 진행한다. 관할별 등록 후보 매핑은 CA-QC 1, JP 1, KR 1, NZ 2개다. 기존 고위험 20개 문항은 전문 유효성 검토 전 실습 은행 투영에서 제외된 상태를 유지한다.

다음 배치 19는 사회과학 `unit:community-rules-context@1` LEVEL 2(공동 활동과 규칙, KR 후보), 직업교육 `unit:career-task-evidence@1` LEVEL 4(활동과 역할, 국제 공통)로 실제 등록 수량을 바탕으로 선정했다. 두 분야는 기존 단원 1개, 독립 문항 2개씩이며 목표 하위 분야의 단원이 없다. 관련 분야의 이후 후보와 선수 단원 관계도 확장했다. [제작 계획](content/production-plan.json) · [제작 대장](content/production-ledger.json)

## 성능 및 확장

대량 원고 등록 전 검사·중복 검사·동일 등록 재실행과 이전 편집 기록 보존을 배치별로 수행했다. 최대 비교 의존 집합은 229개였고 원고 전체를 동시에 읽지 않는 검증 흐름을 유지했다.

| 배치 | 등록 원본 B | dry run ms | 등록 ms | 재실행 ms | 검토 요청 ms | 최종 비교 ms | 검산 ms | 검산 최대 RSS KiB | 유사도 ms |
| ---: | ----------: | ---------: | ------: | --------: | -----------: | -----------: | ------: | ----------------: | --------: |
|   15 |     357,186 |      1,238 |   1,223 |       886 |        6,184 |        1,229 |     236 |           108,256 |     5,440 |
|   16 |     374,999 |      1,483 |   1,624 |     1,158 |        7,290 |        1,556 |     152 |           103,000 |     7,319 |
|   17 |     351,640 |      1,293 |   1,420 |       919 |        6,947 |        1,415 |     147 |           105,152 |     4,680 |
|   18 |     363,902 |      1,406 |   1,575 |       974 |        8,245 |        1,852 |     135 |           102,972 |     5,495 |

검토 요청 시 대상 개정의 소유자·지문·상태와 참조된 통제 자료만 조회하며 개별 레코드를 DRAFT에서 IN_REVIEW로 전환하도록 개선했다. 감사와 영수증은 동일 트랜잭션에서 저장한다. 등록 및 검토 전후 기존 레코드·감사·영수증과 기존 출처·권리·라이선스 값이 변하지 않았음을 실제 확인했다.

별도 합성 3,000레코드(500개씩 6회), 검토 요청 30회에서 변경 전 등록 1,206ms, 검토 요청 3,889ms, 세부 조회 693ms, 최대 RSS 333,172 KiB였다. 변경 후 등록 1,089ms, 검토 요청 267ms, 세부 조회 1,650ms, 최대 RSS 268,340 KiB였다. 검토 요청은 개선됐지만 대상 통제 자료를 조회하는 세부 정보 경로의 비용은 이 실험에서 증가했다. 신규 배치의 실제 검토 요청 시간에는 로컬 작성 도구의 검증 및 여러 요청이 포함된다. 일괄 등록과 장기 규모의 통제 자료 조회, 계획 처리의 증분화가 남아 있다. 단일 프로세스의 최대 RSS 외 전체 시스템 메모리는 계측하지 않았다.

이전 PR #31에서는 20,000개와 100,000개 합성 자료의 디스크 기반 중복 검사(10,323ms / 53,590ms, 최대 RSS 175,508 / 322,792 KiB)를 실행했다. 100,000개 입력에서 의도 중복 1개를 찾았다. 합성 데이터는 교육 콘텐츠 실적으로 집계하지 않는다.

## 회귀 및 운영

TypeScript, Astro 검사, ESLint, 단위 테스트 274개 통과, Windows 심볼릭 링크 권한에 따른 기존 검사 1개 건너뜀을 확인했다. 저장소·비밀 패턴·콘텐츠·제작 대장·다국어 검사와 설계·제품·탐색·지역화·학습·문제·채점 미리보기 빌드를 실행했다. 공개 제품 출력 HTML 287개·파일 335개·지역 링크 및 리소스 참조 25,360개를 확인했다. DESIGN-01C의 153개 파일 및 SHA-256 152항목도 보존됐다.

사용자 일시정지 후 처음 재실행한 브라우저 검사에서 347개 통과, 12개 건너뜀, 오프라인 관련 28개가 실패했다. 중단되었던 채점 미리보기 빌드의 후처리 단계가 누락되어 `service-worker.js`가 없음을 확인했다. 전체 채점 미리보기 빌드를 재실행하여 서비스 워커 51,471 B 및 오프라인 셸 185개, 팩 293개를 생성했다. 이후 Chromium·Firefox·WebKit 전체 브라우저 회귀 375개가 통과했고 기존 Chromium 전용 조건 12개를 건너뛰었다(5.4분). 테스트와 시간 제한을 변경하지 않았다. Windows는 프로젝트 내부 임시 경로와 설치된 CLI를 사용했으며 동결 설치·의존성 검사·전체 `pnpm verify`는 Foundation CI에서 확인한다.

배치 15~18의 원고와 검증 파일 87개·6,885,366 B를 보존했다. 해당 구간에서 생성한 합성 편집실 성능 테스트 DB 2개·10,584,064 B를 확인하고 E: 휴지통으로 옮겼다. 착수 시 E: 여유 공간 2,487,546,003,456 B, 23:12 JST 이후 정리 확인 시 2,487,512,096,768 B를 기록했다. 여유 공간에는 빌드, 다른 작업 및 휴지통이 영향을 미칠 수 있다. 착수 시 전체 프로젝트 논리 용량 및 순수 작성 시간은 독립적으로 계측하지 못했다. 프로젝트 내부 지정 경로를 사용했으며 운영체제·Codex 자체 쓰기는 전수 계측하지 못했다. 실제 보조기기, 모바일 기기·프린터와 독립 전문 검토는 미검증이다. Cloudflare 접근·변경, 배포, 유료 전환, 광고 활성화, 승인 없는 공개는 수행하지 않았다.

[PR #32](https://github.com/Raccoon26/Project-Everyone/pull/32)의 첫 [Foundation CI](https://github.com/Raccoon26/Project-Everyone/actions/runs/50497478810)는 스테이징된 제작 대장 형식 문제로 실패했다. 해당 버전을 포맷하고 다시 제출한 커밋 `33bba66ee1714f7f2dd5c17afe2c1336b1f1f0c8`의 [PR CI](https://github.com/Raccoon26/Project-Everyone/actions/runs/50498296178)가 성공했다. 보호 조건과 필수 리뷰 여부를 확인한 뒤 정상 병합했다. main `7e01053282b77ac6c5926c1615652e17fa07b454`의 [CI](https://github.com/Raccoon26/Project-Everyone/actions/runs/50499267129)도 성공했다.
