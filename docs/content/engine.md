# DEV-03 콘텐츠 엔진

정적 빌드 시 [코드](../../packages/content-schema/src/)가 JSON을 등록하고 기존 Astro 탐색에 공개 가능한 목록을 전달한다. 학습 자료의 릴리스는 별도 명령으로 만든다. 데이터베이스, Worker, 미디어 서비스 또는 인증 연결 없이 로컬에서 검증할 수 있다.

## 콘텐츠 추가 절차

1. 등록된 분류·언어·국가·지역과 공통 LEVEL을 확인한다. 콘텐츠 ID로 제목이나 slug를 재사용하지 않는다.
2. 배치의 각 JSON 파일에 레코드 배열을 작성한다. 파일 이름에는 영문 소문자·숫자·하이픈을 사용한다. 초안에는 `purpose: "learning"`, `state: "DRAFT"`를 적용한다.
3. `pnpm content:validate --batch <directory>`로 전체 변경을 검증한다. 실패하면 오류의 `code`, `id`, `revision`, `field`, `file`, `hint`에 따라 입력을 수정한다. 기존 데이터 기준으로 비교하려면 `--against <previous-registry.json>`을 지정한다.
4. `pnpm content:register --batch <directory>`로 dry run 결과를 읽고, `--write <new-registry.json>`을 추가해 새 파일로 내보낸다. 기존 입력과 기존 출력 파일을 덮어쓰지 않는다. 이름이 같은 신규 레코드나 개정 키는 배치 전체에서 검증한다.
5. 실제 교육 자료는 정확성·출처·권리·접근성·위험도 및 필요한 번역·전문 분야 검토를 진행한다. 검토일과 근거를 적고 별도의 발행자가 해당 개정에 승인한다. DEV-03의 공개 CLI는 신뢰된 승인 권한 공급자가 연결될 때까지 정식 교재 발행을 닫아 둔다.
6. [스냅숏 절차](release.md)에서 검증, 생성, 검사, 활성화 및 롤백을 구분한다. DEV-03에서는 로컬 활성화까지만 수행한다.

`--registry <file>` 없이 실행하면 기존 등록 자료와 [v2 추가 등록 파일](../../content/engine/registry.json)을 합친다. `--registry`를 주면 완전한 v2 레지스트리를 읽는다. 분류의 기본 정보와 기존 DEV-02 목록은 마이그레이션 어댑터가 원본에서 합성한다. 기존 분야 또는 과정 개정을 추가할 때에는 v2 파일에 새 개정만 넣는다. 등록 결과 전체를 v2 추가 등록 파일에 복사하면 기존 ID가 중복된다.

## 신규 분야 및 언어 예

다음은 비공개 상태의 등록 예다. 새 분야를 개설 준비 목록에서 검토한 뒤 `visibility`를 `listed`로 설정한 새 개정을 추가할 수 있다. 해당 분야의 세부 학문과 과정도 데이터에서 등록하며, UI와 라우팅 코드는 기존 정적 경로를 사용한다.

```json
{
  "id": "discipline:integrated-studies",
  "revision": 1,
  "kind": "discipline",
  "title": "융합학",
  "locale": "ko",
  "scope": { "kind": "international" },
  "purpose": "listing",
  "origin": "authored",
  "author": "editor-id",
  "state": "DRAFT",
  "risk": "standard",
  "createdOn": "2026-12-13",
  "changedOn": "2026-12-13",
  "change": "initial",
  "reason": "신규 학문 등록",
  "impact": "none",
  "relearn": false,
  "disciplines": [],
  "slug": "integrated-studies",
  "visibility": "draft",
  "links": [],
  "data": { "intro": "여러 학문을 연결하는 분야의 개설 준비 목록입니다." }
}
```

예를 들어 v2 헤더의 `locales`에 `mi`, `countries`에 `NZ`, `subdivisions`에 `{ "code": "NZ-AUK", "parent": "NZ" }`를 추가할 수 있다. 첫 방문 기본값에 포함하려면 [국가별 언어 매핑](../../content/foundation/country-languages.json)에 `"NZ": ["mi", "en"]`을 별도로 등록한다. 학습 설명의 실제 번역과 지원 UI 로케일은 별도로 관리한다.

## 호환과 마이그레이션

- `pnpm content:migrate`는 기존 foundation, catalog, groups, native overlay를 읽고 변환을 미리 본다. `--write <unused-path>`는 v2 레지스트리를 한 번 저장한다. `--input <file>`로 단독 v1 foundation 또는 v2 레지스트리를 검사한다. v2 재실행은 같은 데이터로 돌아간다.
- 운영 탐색은 22개 분야, 22개 세부 학문과 9개 개설 준비 과정의 ID, 경로, 표시 순서와 LEVEL 값을 보존한다. 기존 groups는 분류 표시용 단일 원본으로 유지한다. 같은 ID가 공개 수업 승인까지 받았다는 뜻으로 해석하지 않는다.
- v1의 두 합성 학습 레코드는 원본 v1 호환 경로에서 확인한다. 마이그레이션 결과의 `legacyArchive`는 그 데이터와 정확한 참조 및 기존 언어 설정을 원형으로 제공한다. 동등한 v2 공개 승인으로 변환할 근거가 없으므로 이 레코드와 v1 승인 플래그는 v2 공개 레지스트리에 들어가지 않는다. v2에서 v1으로의 역변환은 지원하지 않는다.
- URL의 slug가 바뀌면 `aliases`에 이전 정적 경로와 기존 ID를 등록한다. 이전 페이지가 새 주소 링크를 제공하며 JavaScript 없이 작동한다. 공개 목록에서 사라진 대상에는 복구 페이지를 만들지 않는다. 실제 HTTP 3xx 응답은 운영 호스트에서 검증할 항목이다.

## 전 학문 문제은행·단계별 풀이 연결

교과서는 예제에서 정확한 풀이 개정을 참조한다. 문제은행, 생성 규칙 및 검증·번역 통계는 독립 항목으로 관리하며 시험 및 채점 자료는 목적에 맞는 별도 공개 범위를 사용한다. [영구 요구사항](all-disciplines.md) · [예제 등록](../learning/writing.md)
