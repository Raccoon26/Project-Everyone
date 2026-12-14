# DEV-10 검증 및 DESIGN-01C 적용

화면 18 오답 노트의 흰 배경·남색 상단선·왼쪽 메뉴·목록과 화면 19 복습 센터의 수치 요약·예정 목록·카드 뒤집기를 적용했다. 화면 20과 달력 대기·완료를 연결했다. 학습자의 실제 기기 기록에서 초기 수치를 계산하며 카드 평가에는 텍스트 라벨과 명시적인 공개 버튼을 사용한다. 개인 대시보드와 검토 경로에는 광고 SDK 및 예시 광고 공간을 추가하지 않았다. 원본 153개 파일 및 SHA-256 152개를 보존한다.

- [PC 복습 센터](evidence/desktop-review.png) · [오답 목록](evidence/mistakes-desktop.png) · [부분 정답 상세](evidence/partially-graded.png)
- [카드 편집](evidence/card-edit.png) · [카드와 수식](evidence/card-revealed.png) · [덱 관리](evidence/decks.png)
- [태블릿 달력](evidence/tablet-calendar.png) · [모바일 통계](evidence/mobile-statistics.png) · [RTL 다크](evidence/rtl-dark.png)
- [제품 빈 상태](evidence/product-empty.png) · [저장 장애](evidence/storage-failure.png)

Windows Chromium·Firefox·WebKit에서 별도 검토 origin과 제품 origin을 열어 실제 오답, 부분 점수, 원본 재풀이, 검증된 새 생성 문제, 카드·덱·오프라인 복습, 중복 병합, 다중 탭 충돌과 용량 오류를 시험했다. DEV-09 DB v2에서 레코드를 유지하고 v3로 열린 것을 확인한다. 기존 v1 유효·손상 마이그레이션 테스트도 유지한다. 제품 빌드에서 검토 도구·미공개 문제·정답·합성 기록을 찾는 회귀 검사를 실행한다.

한국어·영어 사용자 표시와 아랍어 RTL, 혼합 CJK 문구, 수식 경로, 320–1920 CSS px 경계, 글자 200%, 다크 테마, 초점 및 axe 범위 검증을 연결했다. 31개 추가 언어는 공통 영어 문구를 사용한다. 실물 모바일과 실제 보조기기는 별도 검증 대상이다. 자동 검사 범위는 검토한 브라우저와 페이지에 한정한다.

정식 공개 교재·문제는 0건이며 합성 문제는 기존 noindex·no-store 루프백 검토 origin에만 들어간다. 저장한 개인 카드와 답안은 제품 빌드나 외부 서비스로 전송하지 않는다. SVGO 및 css-what 관련 중간 등급 3건은 현재 허용된 호환 범위로 해결할 수 없어 입력 및 최적화 비활성 상태를 유지한다. [공통 SVG 보안 검토](../design-system/security.md)
