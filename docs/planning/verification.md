# DEV-11 디자인과 검증

학습방·통계·과제와 실제 기록은 DESIGN-01C의 [16](../../design/baseline-01c/screens/desktop/16.png)·[17](../../design/baseline-01c/screens/desktop/17.png)·[20](../../design/baseline-01c/screens/desktop/20.png)을 참조한다. `ProductShell`과 `ds-control`, `ds-button`, 얇은 구분선과 표를 이어 쓴다. 시험과 성적은 [21](../../design/baseline-01c/screens/desktop/21.png)·[22](../../design/baseline-01c/screens/desktop/22.png)를 참조한다. 정식 날짜·점수·통계를 대신하는 장식용 수치를 넣지 않는다.

키보드로 시작한 뒤 문제를 열 때 제목으로 포커스를 이동한다. 남은 시간은 매 틱마다 읽어 주는 영역과 분리한다. 완료·미응답·검토는 텍스트로 표시한다. 표는 좁은 화면에서 내부 스크롤을 사용한다. 실제 보조기기·모바일 실기기 및 33개 언어의 사람 검토는 별도다.

로컬 명령은 `pnpm verify`, `pnpm build:grading-review`, `pnpm preview:grading`, `pnpm planning:measure`다. 성능 도구는 별도 loopback origin에서 고정 날짜와 시드, 1천 및 1만 기존 행 백업·복원, 10만 기존 행 인덱스 조회, 250개 학습 과제, 실제 합성 문항 20·50·100개와 100문항 채점을 측정한다. 기존 DEV-09/10과 데이터 구성 및 단계가 다르므로 직접 비교한 개선율을 사용할 수 없다. [실행 결과](../dev-11-report.md)

화면 20의 공통 탐색·표·구분선은 유지하고 날짜 범위를 주·월 단위로 조회한다. 21의 남은 시간·현재 문항·답안 선택·이동·제출은 실제 응시 상태를 읽는다. 22의 점수·정답·경과와 결과 표는 저장된 시도에서 계산한다. 시험과 성적에 광고 영역이 없다. [일정 미리보기](evidence/schedule-preview.png) · [주간 일정](evidence/weekly-calendar.png) · [PC 응시](evidence/exam-desktop.png) · [모바일 다크 응시](evidence/exam-mobile-dark.png) · [성적표](evidence/score-report.png) · [RTL 진단](evidence/rtl-diagnostic.png) · [공개 자료 미제공](evidence/public-unavailable.png)

[Windows·Chromium 실측값](performance.md)에 처리 시간을 기록했다.

Chromium에서 공통 지문 `question-stimulus:dev08-archive@1`을 공유하는 두 문항을 각각 열었다. 문항별 조각을 조회하면서 공통 조각은 한 번만 요청했다. 일본 합성 국가 정책은 `curriculum:dev08-regional@1` 및 `exam-framework:dev08-regional@1`과 연결한 뒤 응답을 채점했고, 성적표에서 `grading-contract:dev08-jp-sample@1`을 확인했다. 실제 국가 시험 규칙의 검증은 DEV-18 범위다.
