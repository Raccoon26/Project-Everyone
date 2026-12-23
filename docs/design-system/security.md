# DEV-01 SVG 보안 재검토

| 항목              | 확인 결과                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 잠금 파일 경로    | Astro 7.5.1 → SVGO 4.1.0 → css-what 7.0.0, 그리고 SVGO → css-select 6.0.0 → css-what 7.0.0                                                                                                                                                                                                                                                                                    |
| 취약 및 수정 버전 | 공지 3건 모두 7.0.0에 적용되며 수정판은 8.1.0이다. [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4) · [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942) · [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff)                                                                                             |
| 안정판 호환 범위  | 공식 레지스트리의 SVGO 4.1.0은 css-what ^7.0.0과 css-select ^6.0.0을 요구한다. css-select 7.0.0의 css-what ^8은 SVGO가 선언한 범위 밖이다. 패치된 css-what만 강제하면 검증되지 않은 메이저 조합이 된다. [SVGO 4.1.0 메타데이터](https://registry.npmjs.org/svgo/4.1.0)                                                                                                        |
| 현재 경로         | 브랜드 도형과 검색 아이콘은 소스에 고정한 인라인 path다. Astro의 SVG import/최적화 경로, 동적 HTML 삽입, 외부 SVG 요청과 사용자 SVG 업로드는 없다. 실험적 SVG 최적화 옵션을 설정하지 않았다. [Astro SVG 최적화](https://docs.astro.build/en/reference/experimental-flags/svg-optimization/) 실제 결과물은 정적 HTML/CSS/JS이고 SVG 옵티마이저는 클라이언트로 제공되지 않는다. |
| 대안              | 승인된 고정 path는 인라인으로 직접 렌더링한다. 외부 자료에는 검토된 PNG 같은 래스터 대안을 고려한다. 임의의 SVG/CSS를 앱에 삽입하거나 빌드 입력으로 받지 않는다.                                                                                                                                                                                                              |

정기 감사에는 중간 등급 3건이 계속 표시된다. DEV-06 또는 신뢰되지 않는 미디어를 처음 받아들이는 시점 중 더 이른 시점까지 SVG 파이프라인의 호환 수정판, 입력 허용 목록·크기 제한·격리와 회귀 테스트를 확인한다. 원본 DESIGN-01C 파일은 그대로 보존했다.

## DEV-06 재검토

2026-12-14 JST 기준 공식 npm 메타데이터에서 Astro 7.5.1은 SVGO `^4.1.0`, SVGO 최신 4.1.0은 css-what `^7.0.0` 및 css-select `^6.0.0`을 요구한다. css-what 수정판 8.1.0에 해당하는 공식 호환 조합은 확인되지 않았고 moderate 공지 3건은 남아 있다. DEV-06의 사용자 파일 입력은 바이트 시그니처가 일치하는 래스터와 PCM WAV로 제한한다. 좌표 도형은 임의 SVG나 XML 입력 없이 고정된 서식으로 생성한다. [SVGO 레지스트리](https://registry.npmjs.org/svgo/latest) · [미디어 입력 계약](../media/engine.md)

## DEV-07 재검토

2026-12-14 JST 기준 Astro 7.5.1은 SVGO `^4.1.0`을 요구한다. SVGO 최신 4.1.0의 `css-what ^7.0.0` 및 `css-select ^6.0.0`은 수정된 css-what 8.1.0을 지원하지 않는다. 감사의 기존 중간 등급 세 건은 남아 있으며, 문제 화면도 사용자 SVG 입력과 최적화 경로를 활성화하지 않는다. [DEV-07 입력 경계](../questions/engine.md#분할-출력과-공개-경계)

## DEV-08 재검토

2026-12-14 JST에 npm 레지스트리를 다시 조회했다. Astro 7.5.1의 `svgo ^4.1.0`, SVGO 4.1.0의 `css-what ^7.0.0`과 `css-select ^6.0.0`, css-select 7.0.0의 `css-what ^8.0.0`을 확인했다. 수정판 css-what 8.1.0의 호환 경로는 확인되지 않았다. 기존 중간 등급 공지 3건이 남아 있어 강제 교체 없이 사용자 SVG와 SVG 최적화 비활성 상태를 유지한다. DEV-08 해설의 도형은 검증된 좌표 자료로 생성한다. [SVG 계약](../media/engine.md) · [채점 파일 검증](../grading/engine.md)

## DEV-11 재검토

2026-12-14 JST에 npm 메타데이터에서 SVGO 최신 버전 4.1.0, `css-what ^7.0.0` 및 `css-select ^6.0.0`을 확인했다. 세 공지의 수정판은 모두 8.1.0이다. SVG 사용자 입력과 최적화 경로는 비활성 상태다. 시험은 해시로 검증한 기존 정적 문항·해설과 이전에 승인된 좌표 자료만 사용한다. [SVGO 메타데이터](https://registry.npmjs.org/svgo/latest) · [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff)

## DEV-15 재검토

2026-12-15 JST에 잠금 파일과 npm 레지스트리의 Astro 7.5.1, SVGO 4.1.0 및 css-select 7.0.0 메타데이터를 확인했다. SVGO가 요구하는 `css-what ^7.0.0`과 `css-select ^6.0.0`에는 수정판 css-what 8.1.0의 호환 조합이 없다. 잠금 파일을 유지해 기존 중간 등급 공지 세 건이 남는다. 설치 아이콘은 프로젝트 내부의 고정된 책 윤곽을 래스터화한다. 웹이나 백업 파일의 외부 SVG 입력 및 최적화 경로는 계속 비활성화한다. [SVGO 메타데이터](https://registry.npmjs.org/svgo/latest) · [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff)

## DEV-22 재검토

2026-12-20 JST에 세 GitHub 공지의 수정 버전이 8.1.0이고 잠금 버전 7.0.0이 모두 영향받는 범위임을 확인했다. npm 공개 레지스트리에서 SVGO 최신 4.1.0은 css-what `^7.0.0`, css-select `^6.0.0`을 계속 요구하며 css-select 최신 7.0.0은 css-what `^8.0.0`을 요구한다. 호환되는 상위 수정 경로가 확인되지 않아 강제 업데이트 없이 기존 SVG 입력·최적화 비활성 상태를 유지한다. 번역은 검증된 텍스트 및 Markdown 계약을 사용하며 임의 HTML, 스크립트, 사용자·외부 SVG를 활성화하지 않는다. [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff) · [SVGO 공식 메타데이터](https://registry.npmjs.org/svgo/latest)

## DEV-23 출시 전 검토

2026-12-20 JST에 Astro 최신 7.5.2, SVGO 최신 4.1.0 및 css-select 최신 7.0.0의 npm 메타데이터를 확인했다. SVGO가 선언한 css-what `^7.0.0`과 css-select `^6.0.0` 범위에서 세 중간 등급 공지의 수정판 css-what 8.1.0으로 연결되는 호환 조합을 확인하지 못했다. 현재 잠금 파일을 유지하고 사용자 및 외부 SVG 입력·최적화 경로는 비활성화한다. 출시 전 호환 수정 경로와 입력 경계의 회귀 검증을 다시 수행한다. [Astro 최신](https://registry.npmjs.org/astro/latest) · [SVGO 최신](https://registry.npmjs.org/svgo/latest) · [css-select 최신](https://registry.npmjs.org/css-select/latest) · [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff).

## DEV-24 재검토

2026-12-20 JST에 npm 메타데이터를 다시 확인했다. Astro 7.5.2가 SVGO ^4.1.0을 요구하고 최신 SVGO 4.1.0이 css-what ^7.0.0 및 css-select ^6.0.0을 요구한다. css-select 7.0.0은 css-what ^8.0.0을 사용한다. 수정판 8.1.0을 연결할 호환 경로가 확인되지 않아 세 중간 등급 공지 우회 방지 및 기존 외부·사용자 SVG 입력과 최적화 비활성 상태를 유지한다. 운영 승인 전 다시 검토한다. [Astro 메타데이터](https://registry.npmjs.org/astro/latest) · [SVGO 메타데이터](https://registry.npmjs.org/svgo/latest).

## DEV-28 재검토

2026-12-21 JST 공식 npm 메타데이터의 Astro 7.5.2, SVGO 4.1.0, css-select 7.0.0 및 기존 GitHub 공지의 수정판 css-what 8.1.0을 재확인했다. 잠금 범위에서 호환 수정판이 확인되지 않는다. 직접 감사의 중간 등급 3건은 유지하며 기존 외부·사용자 SVG 처리와 최적화를 활성화하지 않았다. [SVGO](https://registry.npmjs.org/svgo/latest) · [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff).

## DEV-29 재검토

2026-12-21 JST npm의 SVGO 4.1.0(`css-what ^7.0.0`, `css-select ^6.0.0`)과 최신 css-what 8.1.0을 재확인했다. `pnpm audit --audit-level high`에서 기존 중간 등급 공지 3건만 보고됐으며 새 고정 WebAuthn 라이브러리의 추가 공지는 감사에서 보고되지 않았다. 현 잠금 조합에 호환되는 수정 경로를 확인하지 못해 외부·사용자 SVG 처리 및 최적화 비활성 상태를 유지한다. [SVGO](https://registry.npmjs.org/svgo/latest) · [css-what](https://registry.npmjs.org/css-what/latest).

## DEV-31 감사

2026-12-22 JST 설치된 pinned pnpm의 `audit --audit-level high --json` 결과 중간 등급 3건, 높음 및 치명적 0건을 확인했다. 코드 및 잠금 파일의 기존 SVG 입력·최적화 비활성 설정을 유지한다. 호환 수정 경로 미확정 상태를 공개 전 의존성 차단 대장과 함께 검토한다.

### DEV-32 보안 재검토

2026-12-22 npm high/critical 0, moderate 3. Astro 최신 7.5.3의 SVGO ^4.1.0 경로에도 css-select ^6.0.0 및 css-what ^7.0.0이 남으며 별도 css-select 7.0.0 / css-what 8.1.0이 존재한다. 호환 가능한 상위 수정 경로를 확인하지 못했다. 현재 외부/사용자 SVG 입력·최적화 경로 비활성, 승인 디자인 원본 불변. 미확인 HTML/임의 코드 및 보호 정답은 공개 빌드에서 제외한다. [DEV-32 보고서](../dev-32-report.md).

### LQ-02 재검토

2026-12-23 JST GitHub 공개 보안 공지에서 세 건의 중간 등급 및 수정판 css-what 8.1.0을 다시 확인했다. 구조 구분자 처리 오류로 인한 CSS 주입 위험, 중첩 선택자 파싱 및 직렬화 과정에서의 호출 스택 소진이 각각 해당한다. 잠금 파일의 css-what 7.0.0은 영향을 받는다. npm 최신 Astro 7.5.3은 SVGO ^4.1.0을, 최신 SVGO 4.1.0은 css-what ^7.0.0과 css-select ^6.0.0을 요구하며 css-select 7.0.0은 css-what ^8.0.0을 사용한다. 현재 선언된 범위에서 호환 수정 조합을 확인하지 못했다. 외부·사용자 SVG와 임의 CSS 입력 및 SVG 최적화 경로 비활성을 유지하고 강제 의존성 변경을 적용하지 않았다. UI 사전은 검증된 텍스트로 처리한다. [CSS 주입 공지](https://github.com/advisories/GHSA-4x64-245j-54h4) · [파싱 공지](https://github.com/advisories/GHSA-2xp8-p559-r942) · [직렬화 공지](https://github.com/advisories/GHSA-9j36-46c5-8qff) · [SVGO](https://registry.npmjs.org/svgo/latest).

### LQ-02E 재검토

2026-12-23 JST에 GitHub의 세 공지 및 npm 공식 메타데이터를 다시 조사했다. css-what 8.1.0이 수정판이고, 잠금 7.0.0은 세 공지의 영향 범위에 속한다. Astro 최신 7.5.3, SVGO 4.1.0, css-select 7.0.0 및 css-what 8.1.0을 확인했다. SVGO의 css-what `^7.0.0` 및 css-select `^6.0.0` 요구 조건에서 호환 경로를 찾지 못했다. 외부·사용자 SVG와 SVG 최적화 경로를 활성화하지 않으며 강제 잠금 변경을 적용하지 않았다. 독립 보안 작업으로 호환되는 상위 수정판과 회귀 검증을 지속한다. [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff) · [SVGO 메타데이터](https://registry.npmjs.org/svgo/latest).

#### LQ-02E Foundation CI 후속 대응

PR #51의 최초 Foundation CI [실행 51325486128](https://github.com/Raccoon26/Project-Everyone/actions/runs/51325486128)에서 의존성 감사가 중간 7건, 높음 2건으로 실패했다. 새 높음 공지는 domutils의 넓거나 중첩된 문서의 CPU 소진 및 중첩 피드의 객체 증식에 관한 것으로 수정판은 4.1.0부터다. 기존 Astro 7.5.1 → SVGO 4.1.0 → css-select 6.0.0 → domutils 3.2.2 경로는 영향을 받는다. [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) · [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr).

상위 패키지의 호환 업데이트가 아직 없으므로 Project Everyone의 Node 24 환경에서 제한된 호환성 검증을 시행했다. 격리 npm 설치에서 SVGO ESM의 css-select 7.0.0, css-what 8.1.0, domutils 4.1.2 조합을 시험했고 기존 SVGO ESM과 신뢰된 합성 SVG의 속성·클래스·자손·형제·순서·의사 클래스 선택자 12개 결과의 정확 일치를 확인했다. [css-select 7 변경 사항](https://github.com/fb55/css-select/releases/tag/v7.0.0) · [css-what 8 변경 사항](https://github.com/fb55/css-what/releases/tag/v8.0.0). Astro의 실제 최적화 함수는 ESM `import("svgo")`를 사용한다. `pnpm-workspace.yaml`에서 해당 버전과 경로에만 override를 적용하고 pinned pnpm으로 잠금 파일을 재생성했다. 로컬 잠금 공급망 정책, frozen lockfile 검사 및 전체 잠금 그래프 감사에서 중간·높음·치명적 모두 0건을 확인했다. 실제 Astro ESM 합성 회귀 12개를 테스트에 추가하여 새 잠금으로 CI에서 실행한다.

SVGO 배포물 자체의 사전 번들된 CommonJS 및 브라우저 코드까지 재빌드하거나 취약성 제거를 확인한 범위는 아니다. 실제 프로젝트는 해당 CJS/브라우저 옵티마이저를 호출하지 않고 외부·사용자 SVG 입력 및 최적화를 활성화하지 않는다. 감사 결과는 설치 의존성 그래프에 대한 현 시점 판정이다. 상위 SVGO 공식 호환 릴리스가 나오면 override 제거와 추가 회귀를 검토한다.

### LQ-02F 재확인

2026-12-23 JST 기존 잠금의 `pnpm audit --audit-level high --json` 결과 알려진 권고 전체 0건(정보·낮음·중간·높음·치명적 각각 0, 전체 종속성 610개). npm 공식 메타데이터는 SVGO 4.1.0, css-select 7.0.0, css-what 8.1.0, domutils 4.1.2를 반환했으며 기존 override와 잠금 파일을 유지한다. [SVGO 공식 릴리스](https://github.com/svg/svgo/releases) · [css-what 공지](https://github.com/advisories/GHSA-4x64-245j-54h4) · [domutils 공지](https://github.com/advisories/GHSA-42h4-gpjh-8xhf). 실제 최적화 경로는 새로 활성화하지 않았고 프로젝트 소스에서 SVGO CJS/브라우저 옵티마이저 직접 호출을 찾지 못했다. 사전 번들의 전수 보안 검증과 외부·사용자 SVG 지원은 범위 밖에 남겨 둔다. 공식 상위 패키지 수정 및 전체 검증 이후에만 기존 예외를 재검토한다.
