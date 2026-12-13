# 기술 스택과 ADR

공식 문서 및 npm 레지스트리 확인일은 2026-12-13 JST다. 패키지 버전은 현재 기반의 호환성 조합이다. 후속 후보는 채택 시점에 업스트림 릴리스, 지원 브라우저, 보안 공지, 라이선스 및 전이 의존성을 다시 확인한다.

## ADR-01 · 정적 기본값과 선택적 인터랙션 · 채택

Astro 7.5.1(MIT) 정적 빌드, TypeScript 6.0.3(Apache-2.0), 네이티브 HTML/CSS를 채택한다. 페이지 정적 생성과 작은 클라이언트 모듈을 기본으로 하여 초기 실행과 무료 Worker 요청을 줄인다. React 19.3.1과 Astro React 7.1.10(각 MIT)은 복잡한 상태를 가진 섬에서만 고려한다. Astro 7용 통합 모듈은 별도 피어 및 React·React DOM의 호환 버전 확인이 필요하다. MDX 8.2.0(MIT)은 Astro 7.5 이상 후보이며, 신뢰된 컴포넌트와 번들만 허용한다. Markdown과 구조화 JSON을 기본 계약으로 삼는다. React와 MDX는 PROPOSED이며 설치 범위 밖이다. [Astro 렌더링](https://docs.astro.build/en/guides/on-demand-rendering/) · [React 통합](https://docs.astro.build/en/guides/integrations-guide/react/) · [MDX 통합](https://docs.astro.build/en/guides/integrations-guide/mdx/)

TypeScript 최신 안정판은 7.0.2로 확인했다. 설치된 Astro 타입 검사 도구가 5·6을, typescript-eslint가 6.1 미만을 지원하므로 안정 6.0.3을 택했다. 변경 결과로 런타임 및 무료 인프라 비용은 바뀌지 않으며, 편집기·검사 재현성과 검증 도구 지원이 유지된다. TypeScript 7 전환은 피어 범위와 전체 CI 통과를 확인한 뒤 별도 ADR로 다룬다. [TypeScript 패키지](https://www.npmjs.com/package/typescript) · [Astro check](https://www.npmjs.com/package/@astrojs/check) · [typescript-eslint 지원](https://typescript-eslint.io/users/dependency-versions/)

## ADR-02 · 로컬 상태 및 데이터 계약 · 채택

IndexedDB를 구조화된 로컬 학습 기록에 사용한다. Service Worker, Cache API, PWA는 DEV-15에 도입하고 iOS/Android 저장소 제거·할당량·버전 갱신을 검증한다. 버전이 있는 JSON과 Zod 4.6.7(MIT)으로 합성 계약을 검사한다. Markdown 본문, 구조적 JSON, ID·개정 메타데이터, 선택적 렌더러를 분리한다. 브라우저 플랫폼 표준의 경우 패키지 버전 대신 지원 매트릭스를 적용한다. [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) · [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)

## ADR-03 · 평가·계산·시각화 · PROPOSED

수식은 KaTeX 0.19.1(MIT)의 HTML+MathML을 출발점으로 하되 리더 점검을 통과해야 한다. 기호 연산은 mathjs 15.3.0(Apache-2.0)의 기능·정확성 후보이며, 정의역·동치 판별 기준과 입력 제한을 통과한 연산만 공개한다. SVG는 간단한 접근 가능한 도식, Canvas는 많은 도형, WebGL 또는 Three.js 0.187.0(MIT)은 복잡한 3D의 필요성이 확인될 때 적용한다. 구형 기기용 텍스트·표·2D 대체를 제공한다. Web Worker에서 무거운 계산을 취소·시간 제한할 수 있게 하고 프로파일이 필요성을 보여줄 때 WebAssembly를 검토한다. DEV-06·08·17에서 각 후보의 성능·유지보수·보안과 라이선스 및 브라우저 지원을 재검증한다. [KaTeX](https://katex.org/docs/options.html) · [mathjs 보안](https://mathjs.org/docs/expressions/security.html) · [Three.js](https://threejs.org/docs/)

## ADR-04 · Cloudflare 정적 콘텐츠와 별도 API · 설계 채택

Workers Static Assets를 공개 읽기 경로로, Workers/D1을 선택 로그인·동기화와 운영용 후보로 채택한다. Turnstile은 남용 위험과 접근성을 검증한 경로에만 적용하는 PROPOSED 후보다. R2·외부 미디어·인증의 사용 시작은 비용 및 정책 승인에 따라 결정한다. 워커, DB, Turnstile 계정 설정 및 비용은 [무료 운영 설계](free-operations.md)를 따른다. 새로운 Cloudflare 구성의 도구 후보는 cf CLI이며 DEV-00에서 CLI 구성과 운영 리소스는 생성하지 않았다.

## ADR-05 · 검증 도구 · 채택

Node 24.19.0 LTS, pnpm 12.29.0 workspace 및 frozen lockfile, ESLint 10.17.0과 Prettier 3.10.2(각 MIT), Vitest 5.1.2(MIT), Playwright 1.66.0(Apache-2.0), axe 통합 4.14.1(MPL-2.0), GitHub Actions 공개 저장소의 표준 Linux runner를 사용한다. pnpm 락파일에 전이 버전을 고정하고 승인되지 않은 설치 스크립트를 제한한다. CI에서 레지스트리 공개 보안 공지의 high·critical을 검사한다. 여기에 포함된 개별 의존성 라이선스는 프로젝트 콘텐츠 및 코드의 공개 라이선스 결정과 별개다. [Node 릴리스](https://nodejs.org/en/about/previous-releases) · [pnpm 설치](https://pnpm.io/cli/install) · [Vitest](https://vitest.dev/guide/) · [Playwright 브라우저](https://playwright.dev/docs/browsers)

### SVG 빌드 의존성 보안 상태

레지스트리 감사에는 Astro의 SVGO에서 사용하는 전이 의존성 `css-what`의 중간 등급 공지 3건이 있다. 수정 버전 8.1.0은 현재 SVGO가 선언한 7.x 범위를 벗어난다. DEV-00 정적 페이지는 SVG를 처리하거나 신뢰하지 않는 콘텐츠를 수신하는 경로가 없다. DEV-06 또는 SVG 수용을 추가하는 변경 중 이른 시점에 지원되는 SVGO 수정 버전으로 갱신하고 전체 SVG 파이프라인을 검증한다. [공지 1](https://github.com/advisories/GHSA-4x64-245j-54h4) · [공지 2](https://github.com/advisories/GHSA-2xp8-p559-r942) · [공지 3](https://github.com/advisories/GHSA-9j36-46c5-8qff)

DEV-01에서 인라인 도형과 Astro SVG 최적화 호출 경로가 분리되어 있음을 확인했다. 지원 범위와 적용 전 검증 조건은 [DEV-01 SVG 재검토](design-system/security.md)에 기록했다.
