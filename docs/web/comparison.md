# 홈페이지 DESIGN-01C 비교

기준은 승인 홈 원본 [PC](../../design/baseline-01c/reference/Project-Everyone_DESIGN-01C_desktop.png) · [태블릿](../../design/baseline-01c/reference/Project-Everyone_DESIGN-01C_tablet.png) · [모바일](../../design/baseline-01c/reference/Project-Everyone_DESIGN-01C_mobile.png), 확장 [화면 01 다크](../../design/baseline-01c/screens/dark/01.png)다.

| 제품 렌더링                       | 비교 범위                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| [PC 홈](evidence/desktop.png)     | 승인 책 로고, 검색 입력과 버튼, 두 줄 탐색 계층, 1200px 구조, 217px 학문 탐색, 구분선과 목록 밀도 |
| [태블릿 홈](evidence/tablet.png)  | 177px 학문 영역과 검색·계정 버튼의 배치, 줄바꿈                                                   |
| [모바일 홈](evidence/mobile.png)  | 검색 독립 행, 접을 수 있는 학문 분야 메뉴, 들어맞는 버튼과 목록, 하단 안내                        |
| [다크 홈](evidence/dark.png)      | 공식 배경·표면·본문·강조 토큰과 선택 상태                                                         |
| [수학 분야](evidence/subject.png) | 상위 이동, 세부 학문, 과정·지원 수준·관련 분야                                                    |
| [통합 검색](evidence/search.png)  | 공통 헤더와 탐색, 입력·필터, 상태 알림과 이동 가능한 실제 목록                                    |

대표 렌더링을 제품 빌드에서 캡처했다. DEV-01의 Shell·Header·Sidebar·Breadcrumb·Footer·ThemePicker를 연결했고, 탐색 레이어는 같은 얇은 경계와 정적 목록을 사용한다. 단계 0–9와 서로 다른 길이의 글자를 함께 표시하기 위해 필터는 이름이 있는 네이티브 Select를 사용한다. 다섯 번째 주요 메뉴는 DEV-01에서 요구한 학습방 순서를 따른다. 현재 과정 개요만 제공하므로 목록의 썸네일 대신 개설 준비 상태를 표시한다. 실제 광고가 없는 홈은 하단 광고 공간을 남기지 않는다. 정식 화면의 디자인 변경 승인과 개별 확장 시안 상태는 별도다.
