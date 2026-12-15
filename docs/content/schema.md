# 콘텐츠 스키마 v2

전송 형식은 `schemaVersion: 2`이고 원래 형식의 읽기에는 `validateFoundationRegistry`를 사용한다. 아래의 47개 편집 유형과 11개 운영 계약은 strict Zod 스키마다. 개별 ID는 `namespace:stable-key` 형식이며 유형의 camelCase는 ID 접두사에서 kebab-case를 사용한다.

| 영역                   | 타입                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 학문 및 교육 구조 11종 | `discipline`, `topic`, `course`, `unit`, `concept`, `learningObjective`, `prerequisite`, `relatedConcept`, `levelFramework`, `curriculum`, `curriculumMapping` |
| 학습 자료 9종          | `explanation`, `definition`, `proof`, `derivation`, `example`, `summary`, `glossary`, `reference`, `learningResource`                                          |
| 문제 및 평가 9종       | `question`, `answer`, `answerExplanation`, `hint`, `assessment`, `rubric`, `gradingContract`, `exam`, `examFramework`                                          |
| 실험 및 미디어 9종     | `experiment`, `experimentModule`, `simulationConfiguration`, `image`, `audio`, `diagram`, `chart`, `map`, `mediaReference`                                     |
| 언어 및 지역 7종       | `locale`, `translation`, `country`, `subdivision`, `jurisdiction`, `regionalContent`, `localizedTerminology`                                                   |
| 운영 계약 11종         | Source, License, Rights, Review, Approval, Content revision, Release, Tombstone, Replacement, Migration, Publication manifest                                  |

[편집 스키마와 필드·관계 카디널리티](../../packages/content-schema/src/model.ts), [manifest 스키마](../../packages/content-schema/src/snapshot.ts), [검증 사례](../../tests/unit/content-engine.test.ts)를 함께 사용한다. DEV-03은 구조와 참조를 검증한다. 렌더링, 계산, 채점, 실험 실행, 미디어 처리 및 수업 관리 등 해당 계약의 실행기를 구현하는 단계는 로드맵에서 각각 관리한다.

## Stable ID 및 revision

- `id`는 콘텐츠의 정체성이고 `revision`은 콘텐츠 내부의 개정 번호다. `schemaVersion`은 데이터 형식, `releaseId`는 정적 배포 단위다.
- 이름과 순서는 본문 데이터다. 개정에 작성일·변경일·종류·이유·직전 개정·학습 영향·재학습 여부를 넣는다. 편집 변경으로 이미 공개된 개정의 키를 재사용하지 않는다.
- `links`는 역할과 정확한 대상 ID·개정을 적는다. 여러 학문이 공통 개념을 참조할 수 있다. 부모 및 선수 지식 그래프의 순환은 거부하며 양방향 `related`는 가능하다.
- 진도 계약은 `eventId, contentId, contentRevision, questionId?, questionRevision?, assessmentVersion?, recordedAt`이다. 제목·순서·문제·정답·번역 업데이트 이후에도 과거 키를 그대로 사용한다. 정정이나 재평가는 `originalEventId`와 영향을 받은 개정에 연결하는 별도의 이벤트다.
- 철회 시 소유권이나 안전상 보존할 수 없는 본문을 빼고 이유 종류·일자·키만 Tombstone에 남긴다. 교체 관계는 이전 키와 후속 키를 연결한다. 원본 학습 기록에는 본문이나 현재 제목이 필요하지 않다.

## 언어·지역·교육과정

`locale`은 콘텐츠/설명 언어이며 대상·보조 언어가 필요한 콘텐츠에는 별도 필드를 둔다. 표시 언어는 사용자 설정이 관리한다. 번역은 정확한 원본 개정, 번역 언어와 자신의 개정, 번역 검토와 용어 검토가 필요하다. 조회 결과는 번역, 검토된 원문, 이전 원본에만 있는 번역, 미지원 또는 열람 불가를 구분한다.

권역은 국제·국가·하위 행정구역으로 분리한다. 시행일은 포함하고 효력 종료일과 검토 기한은 제외하는 날짜 경계를 사용한다. 현행 기록은 같은 언어·적용 권역·분야·규정 식별자로 비교한다. 독립 규정과 다른 언어/지역 자료는 함께 있을 수 있다. 법률·의학·세금·금융은 공식 HTTPS 출처 및 전문 검토가 필요하다. 등록 언어·국가 코드 검사는 레지스트리와 코드 형식을 검증하며 실제 법적 효력을 인증하는 절차는 별도다.

공통 정의는 [LEVEL 모듈](../../packages/content-schema/src/levels.ts)에서 읽는다. 국가별 학년, 대학, JLPT·TOPIK·CEFR·입학·자격 체계와 교육과정 연도는 독립 ID/개정을 가진다. 개념과 단원 순서는 그 체계의 매핑 데이터로 지정하고 공통 개념 ID는 유지한다.

DEV-07은 기존 `question`에 학습 입력 세부 정보와 정확한 개정 관계를 더하고 `questionStimulus`와 `questionGenerator`를 등록한다. [문제은행 입력·등록 계약](../questions/engine.md)

DEV-17은 `experiment`와 `simulationConfiguration`의 선택 `laboratory` 필드를 정의한다. `experimentModule`의 정확한 개정으로 승인된 모형과 입력 단위·범위를 확인한다. 기존 레코드의 검증과 편집 스키마 v2를 유지한다. [가상 실험·실습 계약](../laboratory.md)
