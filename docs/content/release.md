# 공개 검증 및 로컬 배포 후보

## 편집과 승인

상태는 DRAFT, IN_REVIEW, CHANGES_REQUIRED, APPROVED, PUBLISHED, DEPRECATED, ARCHIVED, WITHDRAWN을 사용한다. `verifyRegistration`은 기존 편집본과 비교해 허용된 상태 전환과 공개 개정 보존을 확인한다. APPROVED는 선택 가능 상태이며 테스트나 로컬 포인터에서 릴리스를 활성화해도 승인 기록 자체를 변경하지 않는다. 실제 배포 결과에 근거한 PUBLISHED 등록은 운영 단계에서 연결한다.

공개 검증은 개정의 지문, 변경일 이후 평가, 작성·검토·발행 역할 분리, 최종 승인과 유효기간, 필요한 검토 유형, 자료와 출처별 권리, 참조 개정 전체의 포함 여부를 확인한다. 표준 위험도 검토를 요구하고 법률·의학·세금·금융 분류 및 고위험 의존 관계는 전문 검토를 요구한다. 로컬 검증기는 검토자의 신원·자격이나 설명의 정확성을 인증하지 않는다. 정식 공개 후보의 권한 공급자는 독립 시스템에 연결할 계약으로 유지하고 DEV-03의 CLI에서는 발행을 닫아 둔다. 합성 검토는 test 채널에서만 사용한다.

Source에는 유형·제목·저자·발행자·공식 URL 또는 식별자·발행/접근일·적용 개정을 둔다. Rights에는 권리자·귀속·출처·라이선스·교육 목적·변형·재배포 허용 여부를 기록한다. 공개는 확인된 교육 이용과 재배포 권리가 있는 후보에만 허용한다. 변형이 필요한 자료는 해당 사용 조건도 편집 검토에서 확인한다. 자체 콘텐츠 CC BY 4.0 상태는 PENDING_APPROVAL이다.

## 명령과 무결성

```sh
pnpm content:inspect --release local-example --as-of 2026-12-13
pnpm content:build --release local-example --as-of 2026-12-13 --store .content-store
pnpm content:verify-snapshot --snapshot .content-store/releases/local-example
pnpm content:rollback --release local-example --store .content-store
pnpm content:active --store .content-store
```

`content:build --activate`로 검증이 끝난 후보를 바로 활성화할 수 있다. 합성 데이터 실증은 별도의 임시 store와 `--test`를 사용한다. `--members`를 쓰면 개정 키 배열로 한 릴리스의 범위를 명시할 수 있다. 같은 Release ID에는 바이트가 같은 데이터만 재생성할 수 있다.

manifest는 버전·릴리스·기준일·채널과 파일별 분류 인덱스, 상대 경로, 레코드 수, 크기 및 SHA-256을 포함한다. 파일은 대표 학문·유형·언어·권역과 안정된 ID 버킷별로 최대 256 KiB 단위로 묶는다. 다른 학문에서도 같은 개정을 참조할 수 있다. 레코드 본문의 유형별 상한과 묶음 한도는 항목 수의 제한과 구분한다. 로딩하는 쪽에서 필요한 조각만 가져올 수 있다. 저장소에는 공개 본문 후보만 포함하며 관리자 검토 근거, 계정 식별자 및 승인 레코드는 공개 manifest나 조각에 포함하지 않는다. 권리에 필요한 공개 출처명과 저작자 표시만 남긴다.

정적 자산은 현재 Free의 버전당 20,000개, 파일당 25 MiB 한도를 고려한다. 필요하면 정적 분할 전략과 호스팅 구조를 조정하며 전체 교육 콘텐츠 수에 상한을 두지 않는다. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

## 활성화·롤백 및 보안 경계

로컬 store는 같은 파일시스템 안의 임시 작업을 검증한 뒤 검증된 후보 디렉터리를 이동한다. 후보의 영수증 해시와 전체 파일을 다시 확인한 후 활성 포인터를 원자적으로 교체한다. 동일 store의 쓰기는 디렉터리 잠금으로 직렬화한다. 검증 실패 시 정상 포인터는 유지한다. 새 철회로 활성본을 계속 제공할 수 없으면 포인터가 비활성 상태로 바뀐다. 철회 정책과 과거 공개 개정 지문은 롤백 후에도 활성 포인터에서 유지하므로 수정본 덮어쓰기와 이전 철회 자료 재활성화를 차단한다.

경로는 정규화와 허용 목록을 거치며 입력·출력의 심볼릭 링크를 거부한다. 손상된 JSON, 해시·크기·레코드 수 불일치, 중복 키, 미등록 조각과 누락 참조를 거부한다. 신뢰할 수 있는 로컬 디렉터리와 파일시스템 권한을 전제로 하며, 해시를 원격 서명이나 권한 검증으로 사용하지 않는다. 원본 비공개 보관에 이 store를 사용하거나 공개 Git에 초안·미공개 시험자료·개인정보를 커밋하지 않는다. 마크다운은 데이터로 취급하고 사용자 MDX/JavaScript·HTML 삽입이나 SVG 처리기를 실행하지 않는다.

Cloudflare 운영 배포와 HTTP 리디렉션, 정전·다중 호스트에서의 파일시스템 원자성은 별도 환경 검증 항목이다. 운영 인프라 관련 기준은 [계정 제한](../cloudflare-account.md)을 따른다.
