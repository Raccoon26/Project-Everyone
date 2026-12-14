# Codex Cloud 개발 환경 검증

2026-12-14 JST에 GitHub `main`의 `4c63b53350ead89db8e71387047ae2a2dba619d8`을 기준으로 검증했다. Cloud Linux의 기존 체크아웃을 사용했다.

## 실행 환경

| 항목            | 관측값                                                                         |
| --------------- | ------------------------------------------------------------------------------ |
| OS              | Debian GNU/Linux 13 (trixie), x86-64                                           |
| CPU             | AMD EPYC 9V74, 논리 CPU 5개 노출, cgroup 할당량 4 CPU                          |
| 메모리          | 시스템 표시 33 GiB, cgroup 제한 32 GiB, 검증 중 cgroup 최고 사용량 약 3.45 GiB |
| 저장 공간       | 작업공간 파일시스템 63 GiB, 검증 중 58 GiB 가용                                |
| 도구            | Node.js 24.19.0, pnpm 12.29.0, Playwright 1.66.0                               |
| 브라우저 병렬도 | 저장소 Playwright 설정의 작업자 3개                                            |

## 설치와 실행

- Node 배포본의 SHA-256을 확인하고 `pnpm install --frozen-lockfile`로 의존성을 설치했다. Playwright Chromium, Firefox, WebKit을 설치했다.
- WebKit에 필요한 Debian 라이브러리는 서명된 패키지 저장소를 통해 받아 작업공간에 설치했다. 번들에서 해당 라이브러리를 로드하도록 연결하고, 로컬 테스트 프로세스에서는 시스템 라이브러리 캐시 검사 대신 실제 브라우저 실행과 렌더링을 확인했다.
- Cloud 테스트에서 Firefox 콘텐츠 샌드박스의 사용자 네임스페이스 초기화가 읽기 전용 `/proc/self/uid_map`에서 실패했다. 격리된 로컬 테스트 호출에만 `MOZ_DISABLE_CONTENT_SANDBOX=1`을 적용했다.
- 저장소 루트에서 `pnpm dev --port 4324`로 시작 및 재시작을 확인했다. 홈과 `/subjects/` 모두 HTTP 200을 반환했고 각각 학문 목록과 과정 목록 탐색 링크를 포함했다.
- Codex Cloud 설정 초안에 설치 스크립트와 시작·검증 지침을 저장했다. 환경 게시 및 게시본으로 시작한 새 작업의 복원 검증은 남아 있다.

## 검증 결과

| 검사                        | 결과                                                                                                                                                |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud Linux `pnpm verify`   | 종료 코드 0. 저장소·콘텐츠·다국어·타입·린트·형식·콘텐츠 규모 검사 통과, 단위 테스트 116개 통과                                                      |
| 정적 제품 빌드 검사         | HTML 203개와 로컬 링크·리소스·폼 대상 참조 21,081개 확인                                                                                            |
| Cloud Linux Playwright      | Chromium·Firefox·WebKit 브라우저 테스트 99개 통과                                                                                                   |
| GitHub `main` Foundation CI | 기준 커밋의 [Foundation CI 실행](https://github.com/Raccoon26/Project-Everyone/actions/runs/49135062070) 성공. 문서 PR 커밋의 CI는 PR 검사에서 추적 |
| 실제 Windows 및 스마트폰    | 미검증. Playwright의 좁은 뷰포트와 터치 입력 검사는 Cloud Linux 브라우저에서 실행                                                                   |

의존성 감사의 high 이상 실패 기준은 통과했다. 감사 결과에 moderate 권고 3건이 남아 있다.
