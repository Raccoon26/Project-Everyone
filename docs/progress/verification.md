# DEV-09 검증과 DESIGN-01C 비교

## 디자인

화면 16의 학습방 및 이어하기, 17의 통계, 20의 달력을 기준으로 제품 헤더, 남색·흰색, 얇은 구분선, 왼쪽 메뉴, 단순 목록 및 표를 적용했다. 데이터가 없는 기기에는 빈 상태를 표시하며 제품이 가짜 수치를 생성하지 않는다. 통계에는 숫자·표가 있고 대시보드의 주간 보기에는 기기에서 계산된 막대가 있다. 노트·북마크·목표·백업을 같은 탐색에 두었다. 주간 및 월간 날짜는 기록 시 기기의 달력 기준을 유지한다. 이전 34개 화면과 원본 체크섬은 그대로 보존한다.

- [PC](evidence/desktop.png) · [모바일](evidence/mobile.png) · [이어서 학습](evidence/resume.png) · [달력](evidence/calendar.png) · [통계](evidence/statistics.png)
- [성적](evidence/grades.png) · [북마크](evidence/bookmarks.png) · [노트](evidence/notes.png) · [목표](evidence/goals.png) · [백업](evidence/backup.png)
- [충돌](evidence/conflict.png) · [저장 오류](evidence/storage-error.png) · [다크](evidence/dark.png) · [RTL](evidence/rtl.png) · [제품 빈 상태](evidence/empty.png)

## 브라우저와 접근성

검토 경로의 교과서 열람·완료·북마크, 준비된 별도 검토 문제의 응답과 새로고침, 평가 이력, 노트의 다중 탭 충돌, 백업·정상 병합·전체 삭제, 정상 제품 초기 상태, IndexedDB 오류 및 저장 용량 오류를 자동 검증한다. 320~1920 CSS px와 600·850 양쪽 경계, RTL과 200% 글꼴, 다크 모드 및 본문 범위 axe를 확인한다. 실제 iOS·Android·Safari 기기와 보조기기 사용자 검증은 별도다.

신규 시나리오는 Chromium·Firefox·WebKit에서 실행한다. 활성 시간 시험은 Playwright Clock으로 시각을 전진시키고 실제 IndexedDB에 커밋된 시간을 읽어 유휴 시간과 숨겨진 탭의 시간을 확인한다. 절전 및 시스템 시각 변경은 시계 시뮬레이션으로 검증했다. 제품 초기 화면과 교과서 기록 시나리오에서 외부 호스트 요청은 0건이었다. 한국어와 영어의 새 문구를 검증했다. 그 밖의 31개 사전은 공통 영어 문구를 사용하며 RTL 검증에는 아랍어 레이아웃을 포함한다.

## 보안 및 운영

노트와 답안은 신뢰할 수 없는 문자열로 취급한다. 노트에는 브라우저 HTML 삽입이나 Markdown 실행을 연결하지 않는다. 원본 콘텐츠의 링크는 기존 승인 경로 규칙을 따르고 학습 기록의 외부 업로드·분석·광고를 추가하지 않았다. SVG는 Astro의 간접 SVGO 4.1.0과 css-what 7.0.0 경로의 중간 등급 공지 3건이 남아 있다. css-what 수정판은 기존 SVGO의 호환 범위를 벗어난다. DEV-09는 외부 SVG, 사용자 SVG 및 SVG 최적화 경로를 활성화하지 않는다. [SVGO 버전 기록](https://registry.npmjs.org/svgo/4.1.0) · [SVG 보안 경계](../design-system/security.md)
