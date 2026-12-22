# 초기 33개 언어 지원 상태

DEV-22의 실제 키 수, 후속 기능 사전, 자료별 번역 수, 문자·지역·Intl 서식 검증은 [33개 언어 실측 대장](dev-22-language-audit.md)을 기준으로 한다. 일본어 749개 공통 키와 511개 후속 기능 키를 작성·교정했고 독립 언어 검토 및 UI 활성화 승인은 대기 중이다. 아래 표는 DEV-04 당시의 기록이다.

33개 카탈로그에 같은 160개 UI 키를 제공한다. 한국어는 기존 제품의 원문이며 영어는 전체 UI의 기본 폴백이다. 나머지 31개 카탈로그는 같은 UI 원문으로 생성한 검토 대기 초안이다. 모든 언어의 독립적인 사람 번역 검토 완료 수는 0이다. 정식 학습 자료 번역의 공개 승인 건수도 0이다.

| BCP 47  | 해당 언어로 표시한 이름 | 방향 | 지원 상태                          |
| ------- | ----------------------- | ---- | ---------------------------------- |
| ko      | 한국어                  | LTR  | UI_AVAILABLE · 기존 한국어 원문    |
| ja      | 日本語                  | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| zh-Hans | 简体中文                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| zh-Hant | 繁體中文                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| vi      | Tiếng Việt              | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| th      | ไทย                     | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| id      | Indonesia               | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| ms      | Melayu                  | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| fil     | Filipino                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| hi      | हिन्दी                   | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| bn      | বাংলা                   | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| ur      | اردو                    | RTL  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| ta      | தமிழ்                    | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| en      | English                 | LTR  | UI_AVAILABLE · 영어 기본 폴백      |
| fr      | français                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| de      | Deutsch                 | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| nl      | Nederlands              | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| it      | italiano                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| es      | español                 | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| pt      | português               | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| el      | Ελληνικά                | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| sv      | svenska                 | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| no      | norsk                   | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| da      | dansk                   | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| fi      | suomi                   | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| pl      | polski                  | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| cs      | čeština                 | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| ru      | русский                 | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| uk      | українська              | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| ar      | العربية                 | RTL  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| he      | עברית                   | RTL  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| fa      | فارسی                   | RTL  | UI_REVIEW_PENDING · 로컬 검토 대상 |
| tr      | Türkçe                  | LTR  | UI_REVIEW_PENDING · 로컬 검토 대상 |

초안은 MIT 라이선스 [M2M-100 418M](https://huggingface.co/facebook/m2m100_418M)의 [로컬 INT8 변환](https://huggingface.co/gn64/M2M100_418M_CTranslate2)으로 생성했다. 번체에는 별도 변환 규칙을 적용했다. 일부 UI 표기를 점검했으며 독립 언어 검수 및 승인 단계는 대기 상태다. 런타임에서 번역기, 모델 또는 번역 API를 실행하거나 원문을 전송하지 않는다. 번역 생성 도구와 모델은 제품·저장소 의존성에 포함하지 않는다.

검토용 UI JSON은 GitHub에서 검토할 수 있도록 버전 관리한다. 공개 제품 빌드에서 초안 메시지와 HTML을 분리한다. 교육 자료의 비공개 초안은 공개 Git에 넣지 않는다.

LOCALIZATION-QUALITY-01은 33개 언어 전체의 공통 용어와 검색 영역을 직접 개선했다. 현재 사전의 누락, 변경 수, AI 편집 범위 및 지역별 변형에 대한 제한은 [조사 대장](quality-01-audit.json)과 [품질 기준](quality-standard.md)에 기록한다. 해당 변경으로 독립 검토 또는 신규 제품 UI 승인을 부여하지 않았다.
