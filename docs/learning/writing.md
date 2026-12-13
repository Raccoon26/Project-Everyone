# 교과서 작성과 등록

1. 기존 ID를 유지할지 새 학습 목표의 새 ID가 필요한지 결정한다. `discipline` → `topic` → `course`로 연결하고 과정의 `units` 관계에 필요한 개정을 읽기 순서대로 기록한다. 장·절과 단원은 선택적인 `unit.parent` 개정 참조로 표현한다. 선택 단계는 생략할 수 있다.
2. `unit` 또는 `concept`에 목표·선수·관련 개념·설명·미디어·문제·실험 참조를 필요한 만큼 연결한다. 모든 연결은 `{ id, revision }`을 사용한다. 여러 과정에서 같은 개념과 단원을 참조할 수 있다.
3. `explanation.data.level`에는 `easy`, `standard`, `expert` 중 실제 설명 수준을 명시한다. 기존 자료의 생략된 수준은 기본 설명으로 해석한다. `role`로 이론·적용·참고·주의를 구분한다.
4. 예제에 `solution` 관계로 기본 `answerExplanation` 개정을 연결한다. 다른 풀이가 있으면 `alternativeSolution`을 추가한다. `format: "markdown"`과 순서 목록으로 풀이 단계를 작성한다. 예제, 독립 문제, 생성 규칙과 변형은 별도 항목이다. 다른 분야의 자료도 같은 계약을 사용한다.
5. `translation`의 `original`은 번역한 개정과 일치해야 한다. 제목, 본문, 언어, 용어 및 검토 근거를 기록한다. 나란히 표시할 자료는 원문과 번역에 학습 단위의 동일한 `segment`를 작성한다. 지원 언어 UI 문구와 교재 번역은 독립 검토한다.
6. 지역 자료는 국가·행정구역, 기준일·시행일·효력 종료·최종 검토·재검토 기한, 개정과 공식 출처를 기록한다. 자료별 권리와 귀속 및 원문·번역 검토를 충족한 경우에만 승인 후보에 포함한다.
7. DEV-03의 `pnpm content:validate --batch <directory>` 및 `pnpm content:register --batch <directory>`로 계약·참조·공개 가능성을 확인한다. 정식 공개 승인은 사람의 검토와 권한을 요구한다. 격리된 합성 사용례는 `tests/fixtures/learning.ts`의 테스트 전용 레코드에 추가하고 아래 명령으로 확인한다. 실제 자료나 검토자 정보를 이 파일 또는 공개 Git에 추가하지 않는다.

```sh
pnpm build:learning-review
pnpm preview:learning
```

브라우저에서 [교과서 목록](http://127.0.0.1:4326/en/learn/) 또는 [대표 단원](http://127.0.0.1:4326/en/courses/reader-math/units/counting/)을 확인한다. 신규 분야의 예시는 `discipline:23`, `course:reader-new-field`, `unit:classifying`이며 UI와 라우팅 소스 변경 없이 렌더링된다.

## 본문 허용 형식

텍스트는 문단으로 출력한다. Markdown은 문단, 제목·앵커, 순서·비순서 목록, 인용, 강조, 취소선, 표, 코드, 소스 형태의 수식 펜스와 대체 설명을 지원한다. 링크는 확인 가능한 HTTPS 및 같은 본문의 제목 앵커만 허용한다. 링크 선택 전 외부 요청은 없다. Markdown의 인라인 이미지는 대체 설명만 표시하며 미디어 계약은 승인된 기록과 분리한다. Raw HTML은 등록에서 거부하며 방어적으로 허용 목록 밖 요소는 표시 상태와 함께 문자로 취급한다. MDX·JS·iframe 실행, 원격 자원 삽입, SVG 변환은 사용하지 않는다.

[콘텐츠 등록 엔진](../content/engine.md) · [전체 스키마](../content/schema.md) · [출처 및 권리](../content-quality.md)
