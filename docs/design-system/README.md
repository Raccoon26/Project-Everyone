# DESIGN-01C 공통 디자인 시스템

근거는 [DESIGN-01C 공식 명세](../../design/baseline-01c/docs/DESIGN-SPEC.md)와 승인 원본이다. 정적 Astro에서 재사용하는 패키지는 [packages/design-system](../../packages/design-system/)이다. 실제 화면의 서비스 기능은 [화면별 매핑](screen-map.md)의 예정 DEV에서 수행한다.

## 구조와 사용

- `styles.css`는 색상, 테마, 레이아웃·간격·글꼴 및 상태, 접근성·인쇄 규칙을 제공한다. 네이티브 요소에 공통 클래스를 적용하면 별도 런타임 없이 스타일을 쓸 수 있다.
- `Shell`은 헤더·Breadcrumb·Sidebar·본문·광고·Footer의 조합을 가지며 11개 유형을 받는다. 좁은 화면의 탐색은 네이티브 disclosure로 전환한다. 제품 페이지에 사용할 때는 실제 제품 라우트와 명시적인 메뉴 집합을 전달한다.
- `Layout`·`canShowAd`는 레이아웃과 문맥에 대한 한 개의 광고 정책을 제공한다. 일반 학습 화면에 선택적으로 한 영역만 렌더링하고 광고가 없는 상태에는 레이아웃 공간도 남기지 않는다.
- `groupDisciplines`는 레지스트리 항목과 그룹을 합친다. 지정 그룹에 없는 신규 항목도 추가 분야 목록에 나타난다. 현재 22개 필드와 하위 항목은 테스트에서 확인한다.
- ThemePicker, Tabs, Confirmation, Tooltip의 스크립트는 해당 사용 지점에서만 포함된다. 색 테마는 저장 가능한 경우 localStorage에서 복원한다. 차단된 저장소에서는 현재 탭에 적용하며 기본은 System이다.
- 검토 UI는 [Astro 통합](../../apps/web/astro.config.mjs)이 개발 명령 또는 전용 검토 빌드에 추가한다. 기본 `pnpm build`의 `apps/web/dist/`에는 검토 경로가 없다. 전용 검토 결과는 `apps/web/dist-review/`에서 분리한다.

```astro
---
import "@project-everyone/design-system/styles.css";
import Shell from "@project-everyone/design-system/components/Shell.astro";
import Notice from "@project-everyone/design-system/components/Notice.astro";
---

<Shell title="레이아웃 예시" layout="lesson">
  <h1>본문 제목</h1>
  <Notice state="empty"><p>표시할 항목이 없습니다.</p></Notice>
</Shell>
```

## 컴포넌트 카탈로그

62개 검토 패턴은 11개 Astro 컴포넌트와 클래스 기반 네이티브 HTML 조합의 합계다. Dropdown과 Select는 같은 네이티브 선택 요소를, Dialog·Confirmation·Overlay는 하나의 모달 프리미티브를 사용한다.

| 부문      |  수 | 구현 요소와 사용                                                                                                                                                                                                                                                                                                               |
| --------- | --: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 기본 입력 |  10 | Button·Icon button은 `.ds-button`과 `.ds-button--icon`. Text/Search/Number/Range, Textarea, Select, Checkbox, Radio, Switch는 네이티브 입력과 label·fieldset 사용. Switch는 체크박스에 `role="switch"`를 부여한다. 아이콘 단독 동작에는 접근 가능한 이름을 지정한다.                                                           |
| 탐색      |  10 | Header·Navigation, Sidebar, Breadcrumb, Tabs, Pagination, Accordion, Disclosure, Dropdown, Mobile navigation. Accordion은 그룹이 있는 details, Dropdown은 네이티브 select, Pagination은 명확한 이동 링크와 aria-current를 사용한다.                                                                                            |
| 정보      |  13 | Typography, Badge, Tag, List, Table, Data table, Definition list, Divider, Progress, Status, Alert, Notice, Tooltip. 테이블은 caption·scope를 사용하고 필요 시 이름을 갖는 스크롤 가능 영역에 넣는다. 오류 알림은 사용자 동작에 따른 텍스트를 제공한다.                                                                        |
| 상태      |   7 | Loading, Empty, Error, Offline, Permission, Retry, Success. Notice는 상태명과 텍스트를 제공하고, 동적으로 교체되는 영역은 상위 라이브 영역에 결과를 전달한다.                                                                                                                                                                  |
| 대화      |   4 | Dialog, Confirmation, Toast, Accessible overlay. 네이티브 dialog·backdrop, 취소 초기 초점, Esc 및 닫은 뒤 초점 복원. Toast는 해당 동작과 연결된 status 영역에 표시한다.                                                                                                                                                        |
| 학습      |  18 | Lesson heading, Learning objective, Prerequisite list, Explanation, Difficulty, Example, Equation, Diagram, Figure caption, Reference, Hint, Answer explanation, Exercise, Previous/next, Glossary, Curriculum metadata, Jurisdiction metadata, Revision notice. 표준 heading·figure·MathML·dl·details와 탐색 링크로 구성한다. |

Dialog 제목·설명과 여러 탭의 ID는 문서마다 유일하게 전달한다. 탭 패널은 스크립트 없이 순서대로 읽을 수 있으며, 스크립트가 있으면 roving tabindex와 방향키, Home·End, 논리 방향을 적용한다. 양식 검토에서는 서버 제출 없이 오류 텍스트와 초점 이동만 수행한다.

## 디자인 토큰 명세

| 토큰                    | Light                       | Dark                        |
| ----------------------- | --------------------------- | --------------------------- |
| background/text         | #FFFFFF / #222B35           | #151C25 / #E6EDF4           |
| text-secondary/primary  | #596674 / #194B77           | #ACB9C7 / #96C6F4           |
| button/on-button        | #245A8D / #FFFFFF           | #96C6F4 / #151C25           |
| surface/border/selected | #F5F7F8 / #DCE1E6 / #EAF2FA | #202B38 / #354454 / #273B50 |
| edge/focus              | #778798 / #194B77           | #8295A9 / #A8D1FB           |
| success/warning/error   | #17603A / #7B460A / #A62934 | #92DFA7 / #F8CA8A / #FFB2BA |

System은 브라우저 선호 테마를 따르고 High contrast는 검은 배경, 흰 본문, 노란 링크·포커스를 사용한다. `--color-border`는 공식 얇은 구분선, `--color-edge`는 입력·조작 경계를 인지할 수 있도록 추가한 토큰이다. 오류·선택은 텍스트·상태 속성·굵기 또는 경계로도 구분한다.

기준 1rem은 사용자 기본 글꼴 크기다. 본문 0.875rem, 학습 1rem, 페이지 1.75rem, 섹션 1.125rem이고 간격은 0.25~1.5rem로 구성한다. 일반 레이아웃은 최대 75rem, 좌우 여백 1.625rem, 탐색 13.5625rem와 간격 2.125rem다. 기준 글꼴 크기에서 850px 이하는 탐색 177px, 600px 이하는 모바일 disclosure와 15px 여백을 적용한다. 조작 영역은 일반적으로 36px, coarse pointer에서 44px 최소 높이다. 표·코드·수식은 콘텐츠 영역에서만 가로 스크롤할 수 있다.
