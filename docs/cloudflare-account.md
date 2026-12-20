# Cloudflare 계정 제한

Project Everyone의 유일한 Cloudflare 계정은 `9632c3fc47f622a31e7f55f0a76bd788`이다. Git에 두는 값은 계정 식별자이며 API Token 등 인증 비밀은 외부 비밀 저장소에서 주입한다. 계정 생성·설정·리소스 작업은 별도 지시와 Free 플랜·월 0엔 원칙을 따른다. DEV-01 작업에서는 실제 Cloudflare 계정에 접근하지 않았다. [Cloudflare 계정 ID 확인 문서](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)

## 향후 Cloudflare 도구의 선행 조건

1. `CLOUDFLARE_ACCOUNT_ID`는 명시적으로 설정하며 기본 로그인 계정이나 조회 결과의 첫 계정을 사용하지 않는다.
2. 읽기 전용 인증 확인에서 권한이 적용된 계정 및 대상 리소스의 소유 계정을 확인한다. API 실패, 누락, 대상이 다른 계정에 속하는 경우 작업을 중단한다.
3. [공통 가드](../tools/cloudflare-account.ts)에 설정값과 확인 결과를 전달한다. 반환받은 ID를 CLI 옵션, 구성의 계정 항목 또는 API 경로에 직접 사용한다. 하위 작업도 같은 ID를 전달받아야 한다. 리소스로부터 부모 계정을 확인할 수 없으면 변경하지 않는다.
4. Free 상태와 사용자 작업 범위, 예상 과금 여부를 확인한다. 필요한 변경만 수행하고, 인증 비밀·응답 값·다른 계정의 리소스를 변경하거나 로그에 노출하지 않는다.

DEV-01에는 Cloudflare 설정, 배포 스크립트, 토큰 및 실제 운영 리소스가 없다. 계정 가드는 무해한 로컬 단위 테스트로 확인하며 인증 정보 확인은 클라우드 단계의 필수 의존성으로 남긴다.

## DEV-25 읽기 전용 확인

2026-12-20 JST 사용자 승인 범위로 지정 계정 ID와 기존 자원·최근 24시간 집계를 조회했다. 동일 계정이 확인됐고 Worker·D1·Pages·Worker 도메인·DNS 영역은 각각 0개였다. 구독·청구 조회는 권한 제한으로 미확인이다. 운영 변경과 격리 실증은 별도 승인 대기다. [운영 승인과 장애 대응](production-readiness.md).

## DEV-26 계정 및 신규 검증 자원

사용자 승인의 정확한 Worker/D1 명칭, 지정 계정과 Free 확인, 실제 격리 검증 및 두 자원 삭제를 [DEV-26 보고서](dev-26-report.md)와 [격리 절차](isolated-production.md)에 기록했다. 두 목록은 다시 0개였다. 새 격리 접근은 새 승인 범위와 실제 계정 소유권 확인이 필요하며 정식 운영 배포와 구분한다.
