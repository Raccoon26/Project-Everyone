# Release policy / 출시 정책 문안

상태: DEV-32 검토 문안. 사용자 제공 운영자 공개 명칭 **カワウソ**, 문의 **33raccoon33@gmail.com**. 전 세계 이용자를 대상으로 일본을 우선한다는 결정을 받았다. 사용자 지정 도메인은 이후 구매 예정이며 실제 서비스 주소는 미정이다. 초기 후보는 비회원 정적 학습 중심으로 준비한다. 아래 문안은 지역별 법적 검토, 운영자 책임 및 실제 기능 설정에 맞춰 확정 후 공개한다.

## 한국어

### 이용약관 및 교육 자료

Project Everyone은 누구나 무료로 교재와 연습 문제를 활용할 수 있는 종합 교육 서비스입니다. 실제 제공 범위는 공개 승인된 학문, 단원, 언어 및 개정에 따라 달라집니다. 학생과 교사는 회원 가입 없이 학습 자료를 이용할 수 있으며 학습 기록은 기본적으로 사용자의 기기에 저장됩니다.

자료에는 학습 목표, 적용 범위와 개정 정보를 표시합니다. 오류나 오래된 설명은 위 문의 주소로 알려 주세요. 오류가 발견되면 개정하거나 필요한 범위의 공개를 중단할 수 있습니다. 학습용 모의 실험과 평가 결과는 학습을 돕기 위한 것으로 전문적인 의료·법률·안전 판단이나 공식 자격·시험 결과를 대신할 수 없습니다.

권리 확인을 마쳐 CC BY 4.0 표시로 공개된 자체 창작 교육 자료는 출처, 권리자, 개정, 라이선스 주소 및 변경 여부를 밝혀 복제·변경·재배포할 수 있습니다. 별도 권리 표시가 있는 외부 자료와 번역은 해당 조건을 지켜야 합니다. 소프트웨어와 브랜드의 권리는 각각의 표시를 따릅니다. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

### 개인정보 처리방침 및 기기 저장

운영자는 위 공개 문의 주소로 개인정보에 관한 질문과 요청을 접수합니다. 초기 공개에 필요한 법률 문구, 관할, 미성년자·보호자 절차 및 보존 기간은 출시 지역 확정 후 검토합니다.

- 회원 가입 없이 탐색·학습할 수 있습니다. 노트, 목표, 학습 및 복습 기록, 답안, 북마크, 설정, 선택 다운로드는 기기의 브라우저 저장 영역(IndexedDB, 로컬 설정 및 정적 캐시)을 이용합니다. 같은 기기를 다른 사람과 함께 사용하는 경우 해당 기록을 볼 수 있으므로 기기 접근 권한을 관리해 주세요. 브라우저 데이터 삭제·기기 분실 시 로컬 기록이 사라질 수 있으므로 필요한 자료를 내보낼 수 있습니다.
- 계정 기능이 운영 승인을 받아 활성화되면 Google 로그인에서 필요한 식별 정보와 서비스 내부 계정 ID를 연결합니다. 로그인에 필요한 세션, 보안용 임시 값과 동의 상태를 사용합니다. Google 비밀번호나 얼굴·지문 원본은 받지 않습니다. Passkey 등록 및 확인 시 공개키 자격 증명, 챌린지, 검증 상태를 처리합니다. 복구 코드는 원문을 서버에 보관하지 않고 확인용 해시를 기록합니다.
- 학습 기록 동기화는 사용자가 기기에서 동의한 뒤 진행합니다. 동의 철회 및 로그아웃은 기기의 기존 기록을 지우지 않습니다. 계정 기록을 내보내거나 기기 기록과 병합하기 전에 범위를 확인할 수 있습니다. 내려받은 백업 파일은 사용자가 파일 접근 권한을 관리합니다.
- 계정 서비스가 활성화된 경우 계정 삭제는 본인 확인 후 서버 학습 기록, 계정 세션, 인증 수단과 복구 정보를 삭제합니다. 기기 기록 삭제 여부는 별도 선택입니다. 정상 계정 삭제가 확인된 뒤에는 백업 복원 과정에서도 별도의 삭제 원장을 적용합니다. Cloudflare D1 Free의 Time Travel 복원 가능 기간은 7일이며 Paid는 30일입니다. 서비스에서 별도 백업을 가져가는 경우 보존 기간과 삭제 처리 방식을 추가 고지합니다. [Cloudflare D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
- 모든 로그인 수단을 분실한 경우 계정 복구 또는 삭제 심사를 요청할 수 있습니다. 요청 ID는 기기에서 만들어지고 본인 확인은 승인된 담당자가 독립적으로 처리합니다. 접수 자체에는 계정 이메일, 학습 기록, 비밀번호, 신분증 사본을 요구하지 않습니다. 확인되지 않은 요청으로 계정을 이전하거나 삭제하지 않습니다. 문의 경로와 비밀번호가 필요 없는 최소 본인 확인 및 이의제기 절차를 운영 정책으로 확정합니다.
- 오류 진단을 활성화하는 경우 오류 분류와 진단 시각 등 필요한 최소한의 정보를 처리합니다. 비밀값·원본 IP·학습 답안은 진단에 포함하지 않습니다. 실제 서버는 Cloudflare 인프라를 이용하고 로그인은 Google을 이용합니다. 접속 국가 기반 언어 기본값은 승인된 최초 방문 처리에서 국가 값만 사용합니다. 원본 IP는 서비스 학습 기록으로 수집·저장하지 않습니다. 외부 사업자의 자체 처리·보존은 해당 정책을 따르며 공개 전에 관련 계약을 확인합니다. [Cloudflare 개인정보](https://www.cloudflare.com/privacypolicy/) · [Google 개인정보](https://policies.google.com/privacy)
- 광고, 추적 SDK 및 실제 계정 운영은 현재 비활성 상태입니다. 미성년자 데이터나 보호자 동의가 필요한 기능은 적용 지역의 절차와 정책을 검토한 뒤 승인된 경우에만 제공할 수 있습니다. 학교 관리 계정은 학교의 연령·정책·관리자 설정도 확인해야 합니다.

### 문의와 삭제·내보내기

기기 기록 관리 메뉴에서 자료와 기록의 내보내기 및 기기 데이터 삭제를 선택할 수 있습니다. 계정 기능이 활성화된 경우 계정 관리에서 본인 인증 후 계정 내보내기·삭제를 신청할 수 있습니다. 인증 수단이 없다면 공개 문의 주소와 복구·삭제 요청 화면을 이용합니다. 문의에는 비밀번호, 복구 코드 원문, 학습 답안 또는 불필요한 신분증을 첨부하지 마세요.

## English

### Terms of use and educational materials

Project Everyone offers free educational resources and exercises for learners and educators. Available subjects, levels, languages and editions depend on the material that has been reviewed and authorized for publication. You may study without an account and keep learning records on your device.

Each resource identifies its learning scope and edition. Please report errors or outdated content to 33raccoon33@gmail.com. We may correct, replace or withdraw material as needed. Educational simulations and practice scores support learning. Professional medical, legal and safety decisions and official examinations require the appropriate qualified professionals and institutions.

Our rights-cleared educational works specifically marked CC BY 4.0 may be copied, adapted and redistributed with appropriate credit, the license link and an indication of changes. Follow the rights notices on third-party material and translations. Software and brand assets have their own terms. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

### Privacy and local storage

The operator's public name is カワウソ. Contact us at 33raccoon33@gmail.com with privacy questions. Jurisdiction-specific notices, retention schedules and child-protection procedures are subject to review before release.

- Guest study uses browser storage for notes, goals, practice, review records, bookmarks, settings and selected offline resources. People with access to the same device may be able to view the records. Clearing browser data or losing a device may remove records. You can export a backup.
- If the account service is enabled after approval, Google sign-in connects a necessary provider identifier to a service account ID. Sessions and short-lived security values support authentication. Passkey verification uses public-key credentials, challenges and verification status. Fingerprints, facial information and your Google password stay with the respective device or provider. Recovery codes are stored as verification hashes.
- Sync is optional and starts only with your consent. Signing out or withdrawing consent preserves records on your device. You can review data before uploading or merging it and download an account backup. Protect the backup file using your device's access permissions.
- Verified account deletion removes server-side learning records, sessions and credentials. Device records can be removed separately. An independent deletion journal is reapplied during database recovery. Cloudflare D1 offers a seven-day recovery window on Free and a thirty-day window on Paid. Additional backup retention must be disclosed before such backups are used. [D1 recovery](https://developers.cloudflare.com/d1/reference/time-travel/)
- If you cannot sign in, you can request a reviewed recovery or deletion. The initial request uses a private case key and contains no email, learning record, password or identity document. Authorized staff must independently verify ownership and record their decision. An appeal and a separate execution step are supported. The exact verification and retention procedures require operational approval.
- Optional diagnostic processing uses limited technical error details. Learning records do not store raw IP addresses. Cloudflare provides infrastructure and Google provides authentication. When enabled, country-based initial language selection uses a country indicator and preserves manual language choices. Provider practices are governed by their respective policies. [Cloudflare privacy](https://www.cloudflare.com/privacypolicy/) · [Google privacy](https://policies.google.com/privacy)
- Advertising, tracking SDKs and live account services are currently inactive. Rules for children, guardians and school-managed accounts must be checked for the relevant release jurisdiction before enabling account-based features.

### Access, export, deletion and support

Use the local data management page to export or remove device records. When account services are enabled, the account page provides verified export and deletion. If you lose authentication access, use the recovery and deletion request flow or the support email. Please keep passwords, raw recovery codes, learning answers and unnecessary identity documents out of email.

## 지역별 운영 검토

| 지역/규정   | 확인한 공식 근거 및 남은 결정                                                                                                                                                                                                                                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google 계정 | [Google 연령 조건](https://support.google.com/accounts/answer/1350409)은 국가별 자기 관리 연령과 Family Link 및 Workspace 차이를 명시한다. 한국 14세, 미열거 국가는 13세가 기본이다. OIDC의 openid만으로 나이·보호자 권한을 판별할 수 없으므로 계정 활성화 전 대상 범위를 확정한다.                                                                      |
| 미국        | [FTC COPPA](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa)의 아동 개인정보 보호 및 [개정 규칙](https://www.ftc.gov/news-events/news/press-releases/2025/01/ftc-finalizes-changes-childrens-privacy-rule-limiting-companies-ability-monetize-kids-data)의 동의·보존·제3자 광고 조건 적용 여부를 검토한다. |
| EU          | [유럽연합 집행위 안내](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/legal-grounds-processing-data/are-there-any-specific-safeguards-data-about-children_en)와 해당 회원국 기준에 따라 아동 동의 적용과 고지·권리 처리 절차를 확인한다.                                                              |
| 일본        | [개인정보보호위원회 APPI FAQ](https://www.ppc.go.jp/personalinfo/faq/APPI_QA/)를 바탕으로 아동 이해 능력과 대리 동의 및 권리 처리 기준을 검토한다.                                                                                                                                                                                                       |
| 대한민국    | [개인정보보호위원회 공식 안내](https://pipc.go.kr/np/cop/bbs/selectBoardArticle.do?bbsId=BS292&mCode=C050010000&nttId=10951)를 바탕으로 만 14세 미만 법정대리인 동의, 안전한 확인·삭제 절차와 수집 최소화를 검토한다.                                                                                                                                    |

초기 비회원 정적 학습 중심 제공과 계정·광고·진단 비활성화의 안전성을 독립 검토한다. 문의 이메일과 운영자 공개 명칭 이외의 법적 연락처·사업자 정보, 지역, 주소는 운영자가 결정한다. 실제 학생 모집, 아동 정보 수집 및 법적 승인 기록은 발생하지 않았다.

## 日本語（初回公開用の確認案）

### 利用規約・教材について

Project Everyone は、子どもから大人まで、だれでも無料で学べる教育サービスです。教材や練習問題は、確認と公開承認が済んだものから順次提供します。登録されている学問分野であっても、教材がまだ準備中の場合があります。学習のレベルは年齢にかかわらず選べます。

教材には学習のねらい、適用範囲、出典、版を示します。誤りに気付いたときは、運営者カワウソ（33raccoon33@gmail.com）にご連絡ください。安全性や正確性を確保するため、内容を訂正したり、一時的に公開を停止したりすることがあります。医療・法律などの教材や模擬実験は学習用であり、個別の専門的判断や公的な資格認定には適していません。

権利確認が済み、CC BY 4.0 と明示した独自制作教材は、出典・権利者・ライセンス・変更の有無を示すことで複製、改変、再配布できます。外部資料、翻訳、画像等は個別の利用条件に従ってください。

### プライバシーと学習記録（ゲスト利用）

利用登録せずに学習できます。学習履歴、解答、ノート、目標、復習カード、ブックマーク、設定やダウンロードした教材は、主にお使いのブラウザーの保存領域に記録されます。端末を他の人と共有すると、その人が記録を見られる場合があります。端末の紛失やブラウザーのデータ削除に備えて、必要に応じて記録をエクスポートしてください。端末内の記録は設定画面から削除できます。

初回公開候補では、アカウント、クラウド同期、外部広告、追跡用の仕組み、任意の診断情報の送信は無効とします。学習サイトへの接続にはホスティング事業者による通信処理が伴います。問い合わせを送る場合は、返信と対応に必要な内容のみお知らせください。パスワード、本人確認書類、復旧コード等を添付しないでください。保管期間や事業者による通信記録の取扱い、法令上必要となる運営者情報は、公開前に確定します。

お子さまへ：名前、住所、学校名、電話番号などを、学習のために入力する必要はありません。困ったときは保護者や信頼できる大人に相談してください。問い合わせをする場合も必要のない個人情報を書かないようにしましょう。

### 활성화 전 추가 확인

- 일본 PPC FAQ Q1-62는 데이터 종류·사업 성격과 판단 능력에 따라 미성년자 동의를 검토한다. 2026년 7월 성립한 개정법의 미성년자 관련 신규 책임 및 시행 시점·경과 조치의 정확한 적용을 출시 전에 전문 검토한다. 일본어 문안은 작성 후보이며 독립 언어·법률 검토는 대기다. [PPC FAQ](https://www.ppc.go.jp/personalinfo/faq/APPI_QA/) · [2026년 개정 안내](https://www.ppc.go.jp/personalinfo/legal/r8kaiseihogohou/).
- 무료 게스트라도 호스팅 사업자가 처리하는 접속 정보와 문의 이메일 처리, 법적 고지, 보존 기간, 국외 처리 및 신고 절차를 확인한다. 일본 우선과 전 세계 접근 가능성을 함께 고려하여 EU 회원국별 아동 동의, 미국 COPPA, 한국의 법정대리인 관련 적용 여부 등 출시 범위에 대한 심사를 완료한다. [EU 아동 정보 보호](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/legal-grounds-processing-data/are-there-any-specific-safeguards-data-about-children_en) · [FTC COPPA](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa).
- Google은 시험·정식 앱의 분리, 소유 또는 승인된 HTTPS 도메인, 개인정보·약관 링크, 최소 scope와 브랜드 검증을 요구한다. 지정 테스트 프로젝트는 출시 앱으로 전환하지 않는다. 사용자 지정 도메인 확보 및 별도 운영 승인 전 로그인은 비활성 후보로 유지한다. [Google OAuth 운영 정책](https://developers.google.com/identity/verification/authentication-policy-compliance).
- 법률상 운영자 이름·주소·사업 형태·연락처로 추가 고지가 필요한 범위는 실제 운영자와 법무 검토에서 확인한다. 공개 이름과 승인 문의 이메일 이외의 정보를 추정하지 않는다. 무료 서비스이며 유료 판매를 하지 않는 초기 범위에서 소비자 관련 고지의 적용을 확인한다. [일본 소비자청 통신판매 안내](https://www.no-trouble.caa.go.jp/what/mailorder/index.html).
