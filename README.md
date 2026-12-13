# Project-Everyone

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

새 Linux 테스트 환경은 `pnpm exec playwright install --with-deps chromium firefox webkit`으로 브라우저 및 OS 패키지를 준비할 수 있습니다. `pnpm dev`는 로컬 기술 검증 페이지를 실행하고, `pnpm build`는 `apps/web/dist/`에 정적 HTML을 생성합니다. 브라우저 검사 포트는 `FOUNDATION_PORT`로 바꿀 수 있습니다. DEV-00에는 계정 자격 증명이 필요하지 않습니다. 플랫폼별 환경 설정 예제는 [환경 파일](.env.example)을 참고하세요.

- [개발 규칙](AGENTS.md), [요구사항 추적표](docs/requirements-trace.md), [상세 로드맵](docs/roadmap.md)
- [시스템 아키텍처](docs/architecture.md), [기술 스택과 ADR](docs/technology.md), [무료 운영과 추정](docs/free-operations.md)
- [콘텐츠 데이터 모델](docs/content-model.md), [확장성](docs/scale.md), [다국어·지역 설계](docs/localization.md)
- [보안](docs/security.md), [인증과 개인정보](docs/privacy.md), [접근성](docs/accessibility.md), [콘텐츠 품질](docs/content-quality.md)
- [테스트 및 완료 기준](docs/testing.md), [DEV-00 완료 보고서](docs/dev-00-report.md)

검증 페이지는 DEV-00 개발 기반 확인용입니다. DEV-01은 다음 개발 지시 후 진행합니다.

## DEV-01 DESIGN-01C 디자인 시스템

```sh
pnpm dev
# http://127.0.0.1:4321/design-system/
```

[구현 명세와 컴포넌트 목록](docs/design-system/README.md), [34개 화면 매핑](docs/design-system/screen-map.md), [대표 렌더링 비교](docs/design-system/comparison.md), [DEV-01 보고서](docs/dev-01-report.md)를 참고하세요. 검토용 정적 파일은 `pnpm build:design-review`로 생성합니다. `pnpm build`는 정식 정적 출력 경로에 검토 페이지를 추가하지 않습니다.

Foundation CI와 같은 브라우저 검증을 로컬에서 실행하려면 `pnpm exec playwright install chromium firefox webkit` 후 `pnpm verify`를 실행합니다. 전용 Cloudflare 작업은 [영구 계정 제한](docs/cloudflare-account.md)을 따릅니다.
