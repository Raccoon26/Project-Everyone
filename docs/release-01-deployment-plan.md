# RELEASE-01 배포 계획

DEV-32 검토 후보. 사용자가 전 세계 대상·일본 우선 및 도메인 이후 구매를 정했다. 실제 콘텐츠 승인, 정책 검토, 공개 주소 및 배포 승인은 별도 필요하다. 이번 단계의 실제 운영 배포는 없다.

## 운영 구성

| 프로필        | 초기 구성                                                                                                                | 사용 조건                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| A 비회원      | Cloudflare Workers Static Assets, 자산 우선 제공, 모든 계정·동기화·개인정보 API 비활성, 광고·진단 전송 비활성, 기기 기록 | 승인 콘텐츠 및 정책, 실제 origin 확정과 별도 배포 승인                    |
| B 로그인 Free | 동일 정적 자산, `/api/*`만 Worker, Google OIDC/Passkey·주 D1·별도 삭제 원장, 명시 동의                                   | CPU 안정성, 독립 운영자 역할, 복구/보존, Google 운영 앱 및 지역 정책 승인 |
| C Paid 확장   | 승인 후 구독 변경·예산과 호출 CPU 제어 및 DB 분할                                                                        | 실제 수요·지표, 예상 비용, 사용자 승인                                    |

A는 정적 전달 자체를 위한 서버 리소스만 필요하다. Cloudflare의 `workers.dev` 기본 HTTPS 주소는 구입 없이 사용할 수 있으나 해당 이름 사용을 별도 승인받아야 한다. `project-everyone-963.workers.dev` 계정의 기존 하위 도메인이 확인됐다. 구체적 Worker 이름/공개 URL은 확정 전 후보로만 기록한다. 자신의 도메인은 장기적인 주소 안정성과 Google 도메인 검증에 유리하다. 서로 다른 origin은 IndexedDB와 Service Worker 저장소를 공유하지 않으므로 주소를 변경하기 전에 사용자 기록 내보내기/가져오기 및 안전한 이전 안내를 준비한다. 실제 DNS나 구입은 별도 승인한다. [Static Assets 비용과 한도](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).

A의 예시 설정은 템플릿이며 실제 식별자·책임자·origin이 결정된 후만 사용한다.

```json
{
  "account_id": "9632c3fc47f622a31e7f55f0a76bd788",
  "name": "<approved-release-worker>",
  "compatibility_date": "2026-12-20",
  "assets": {
    "directory": "<verified-candidate>/dist",
    "html_handling": "auto-trailing-slash",
    "not_found_handling": "404-page",
    "run_worker_first": false
  },
  "workers_dev": false,
  "preview_urls": false
}
```

실제 Workers 기본 주소를 승인한 경우 해당 주소 사용만 활성화한다. 검토 및 출시 후보는 `noindex`/robots 제한으로 빌드한다. 승인된 정식 HTTPS origin은 `--origin`에서 명시하고 정책 링크 검토 후 sitemap/canonical/hreflang을 확인한다. B에서 `infrastructure/production-worker.ts`를 연결할 때는 자산 binding과 `/api/*` 우세 설정만 사용하며 스크립트 호출이 정적 학습에 필요하지 않게 한다. 활성화할 기능별 설정은 기존 `SYNC_ENABLED`, `PE_ACCOUNT_ENABLED`, `PASSKEY_ENABLED`, `PRIVACY_ENABLED`, `PE_PRIVACY_ENABLED`, `SYNC_RATE`, `PE_OPERATING_PROFILE`, `PE_ACTUAL_SUBSCRIPTION`, `PE_OPERATION_USAGE` 및 명시 origin을 사용한다. 실제 OAuth secret 및 운영자 인증 해시는 저장소 밖으로 공개하지 않고 지정 계정의 보안 바인딩으로 전달한다. 광고는 비활성 상태에서 시작한다. 사용자 지정 도메인 및 운영 Google 프로젝트를 준비하기 전 앱을 게시하지 않는다.

## 발행 후보와 변경 절차

1. 편집실에서 실제 독립 검토 증거, 출처별 권리, 정확 개정 지문과 승인자를 확인하고 `stage`, `activate` 권한을 통해 공개 스냅숏을 확정한다. `roles.json`은 운영자가 검증한 독립 검토자·전문가·발행자 역할만 포함하는 비공개 목록이다.
2. `pnpm content:build-public --store <private-active-store> --database <editorial.sqlite> --roles <private-roles.json> --output <new-private-candidate>` 실행. Windows는 기존 `node tools/build-public-release.ts`를 사용한다. 도메인 미확정이면 origin을 제공하지 않는다. 현재 공개 콘텐츠 0에서는 진입 검증이 실패하며 구조적 후보를 별도로 유지한다. `--rehearsal`은 과거 날짜의 로컬 검증에만 사용하며 실제 공개 origin을 받지 않는다.
3. 도구가 현재 승인·정확 개정과 공개 snapshot의 지문을 대조하고 교재·단원·개념 및 검색·문제·단계별 해설·실습·인쇄·오프라인 분할 자료에 반영한다. 루트 후보는 새 폴더로 만들고 기존 후보를 덮어쓰지 않는다. 생성된 `candidate.json`, `manifest.json`의 SHA-256 및 모든 파일, 링크, 보호 콘텐츠 누락 여부를 확인한다. 20,000 파일/25MiB 개별 한도 및 묶음화 명세를 준수한다.
4. 지정 계정, Free 구독·요금, 자원 소유와 사용량, 승인 공개 origin·정책을 재확인한다. 운영 배포 및 자원 생성을 별도 승인받는다. 승인된 정적 후보 한 버전만 준비하고 검증한 해시와 배포 ID를 기록한다. 승인 전 어떤 후보도 실제 외부 서비스에 활성화하지 않는다.
5. 정식 배포 후 신규 사용자와 기존 사용자 각각 교재·문제·검색·오프라인 갱신을 확인한다. 새 HTML과 자산 배포의 버전 skew를 예방하기 위해 이전 콘텐츠·파일을 유효한 범위에서 보존하고 release manifest를 함께 갱신한다. 브라우저가 Service Worker 갱신을 감지하면 학습 흐름을 중단하지 않고 사용자 갱신 선택을 제공한다. 기존 기록은 정확 콘텐츠 ID·revision을 유지한다.
6. 오류·철회·비정상 자원 소모 시 계정 API를 중지하고 로컬 기록을 보호한다. 승인된 이전 정상 버전과 해시를 대조한 후 활성 포인터와 배포 버전을 되돌린다. 현재 철회 목록에 해당하는 파일은 복원하지 않는다. Service Worker와 CDN에서 철회 자산과 새 manifest를 확인하며, 이전에 오프라인 저장된 자료는 재접속까지 철회 전파가 지연될 수 있음을 알린다. 서버 계정 DB 롤백은 [삭제 원장 복원 계약](release-recovery.md)을 적용한다.

[출시 체크리스트](release-checklist.md) · [DEV-32 보고서](dev-32-report.md) · [비용 모형](operations-profiles.md).

## RELEASE-01B 승인 및 실제 배포 순서

2026-12-22 지정 계정 읽기 조회에서 `project-everyone-963` workers.dev 하위 도메인이 유지되고 Worker 목록이 비어 있음을 재확인했다. 현재 이름 충돌이 관측되지 않은 후보는 `https://project-everyone.project-everyone-963.workers.dev`다. 이름 및 주소를 실제로 예약하거나 자원을 생성하지 않았으며 URL 확정과 배포는 사용자 승인 이후에만 진행한다. [workers.dev 공식 문서](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/). 기본 도메인은 초기 소규모 검증에 적합하며 장기 공개 주소·이전 및 데이터 origin 문제는 앞의 계획을 적용한다.

1. [최초 공개 대장](content/release-01a-candidate-ledger.json)의 우선 두 단원(20개 최신 독립 문제)부터 비공개 읽기 자료에서 독립 전문·언어·권리·발행 승인 증거를 확보한다. 필요하면 다른 검증된 완전 단원을 선택할 수 있다. 후보 목록의 정확 키·지문과 검토 상태가 일치해야 한다. 과거 참조 개정도 발행 종료 전 권리 및 참조를 재검증한다. 최신 20개 문제와 정확 과거 개정 수를 구분한다.
2. 일본 우선 Profile A의 정책·언어 및 실기기 검증, 서비스 주소, 운영자 정보, 공개 안에 대한 사용자의 명시적 승인을 확보한다. 계정(로그인·Passkey·동기화·개인정보 API), 외부 진단 전송, 광고는 비활성 상태로 시작한다.
3. 실제 편집실 권한 제공자와 독립된 발행자가 정확 키 목록을 승인·stage·activate한다. `content:build-public`의 실제 승인 안 및 권한 파일을 사용하고 정식 승인 origin을 명시한다. 권리·독립 검토 실패, 테스트 채널 및 권한 증거 미확인, 철회 또는 참조 누락은 발행 차단. 현재 [초기 구조 manifest](release-initial-manifest.json)의 공개 자료는 0이며 실제 공개용 배포물은 생성되지 않았다.
4. 지정 계정 `9632c3fc47f622a31e7f55f0a76bd788`, 실제 인증 권한·Free 구독과 비용 상태, 실제 이름 충돌·소유 및 원격 한도를 다시 확인한다. Workers Free 20,000 자산 파일, 개별 25 MiB, 정적 파일 제공 자체는 무료이며 스크립트를 호출하는 동적 경로는 별도 제한을 적용한다. [Static Assets 요금](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) · [제한](https://developers.cloudflare.com/workers/platform/limits/). 게스트 정적 프로필의 예상 운영비는 월 0엔, 실제 과금·고객 설정은 공개 직전 재확인한다.
5. 사용자 승인된 정확 리소스와 배포 후보의 SHA-256으로 제한된 새 운영 Worker 및 자산을 배포한다. 신규 D1·R2·통계/광고 SDK는 초기 정적 프로필의 필수 조건이 아니다. 실제 리소스 생성, DNS/도메인, 유료 전환, Google 공개는 각각 별도 승인 범위만 허용한다.
6. 실제 HTTPS에서 경로·검색·교재·채점·로컬 기록·다운로드·Service Worker·정책·언어 설정·키보드·모바일을 확인하고 외부 요청 및 account API 요청이 발생하는지 확인한다. 배포 ID·정확 해시·필요 지표 및 롤백 결정 기록을 남기며 실패 시 공개를 중지하고 사용자 기록·철회 정책을 보호한다. 운영 상태 검증 후 공개 완료를 기록한다.

초기 정식 서비스 언어는 사용자 결정에 따라 한국어·일본어·영어로 확정한다. 세 언어 실제 UI와 승인된 콘텐츠의 학습 흐름을 검증한 뒤에만 초기 공개 후보로 선정한다. 30개 언어 확장은 별도 장기 로드맵으로 관리하며 기존 모든 자료·개정·UI를 보존한다. 출시 차단 및 운영 승인 절차는 유지한다.
