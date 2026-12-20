const en = {
  title: "Beta participation and diagnostics",
  intro:
    "Learning is available without an account or beta participation. This local preview is for voluntary testing of approved features.",
  pending:
    "Consent wording is pending independent legal review. No participants are being recruited in this environment.",
  participate: "Participate in the beta on this device",
  report: "Keep optional diagnostic records on this device",
  help: "Records contain fixed error codes, timestamps and occurrence counts. They expire after 30 days. No error reports are sent automatically. You can export or delete them.",
  separate:
    "Account linking and learning-record synchronization are separate choices in account settings.",
  account: "Account settings",
  save: "Save beta preferences",
  withdraw: "Withdraw beta participation",
  clear: "Delete diagnostic records",
  export: "Export diagnostic records",
  access: "Record an accessibility issue",
  status: "Beta participation",
  active: "Participating",
  inactive: "Not participating",
  enabled: "Diagnostics enabled",
  disabled: "Diagnostics disabled",
  saved: "Preferences saved",
  failed: "Preferences could not be saved. Diagnostics are optional.",
  removed: "Diagnostic records deleted",
  count: "Recorded error occurrences",
  date: "Preference revision",
  noScript: "JavaScript is required to change device beta preferences.",
};
const ko: typeof en = {
  title: "베타 참여 및 오류 기록",
  intro:
    "계정이나 베타 참여 없이도 학습할 수 있습니다. 이 로컬 검토 환경에서 승인된 기능의 테스트에 자발적으로 참여할 수 있습니다.",
  pending:
    "동의 문구는 독립 법적 검토 대기 상태입니다. 이 환경에서는 실제 참여자를 모집하지 않습니다.",
  participate: "이 기기에서 베타에 참여",
  report: "선택적 오류 기록을 이 기기에 보관",
  help: "고정 오류 코드, 발생 시각 및 횟수만 기록하며 30일 뒤 만료됩니다. 오류 보고는 자동 전송되지 않습니다. 내보내기 또는 삭제가 가능합니다.",
  separate: "계정 연결과 학습 기록 동기화는 계정 설정에서 별도로 선택합니다.",
  account: "계정 설정",
  save: "베타 설정 저장",
  withdraw: "베타 참여 철회",
  clear: "오류 기록 삭제",
  export: "오류 기록 내보내기",
  access: "접근성 오류 기록",
  status: "베타 참여 상태",
  active: "참여 중",
  inactive: "미참여",
  enabled: "오류 기록 활성",
  disabled: "오류 기록 비활성",
  saved: "설정을 저장했습니다",
  failed: "설정을 저장하지 못했습니다. 오류 기록은 선택 기능입니다.",
  removed: "오류 기록을 삭제했습니다",
  count: "기록된 오류 발생 횟수",
  date: "동의 문구 개정",
  noScript: "기기 베타 설정을 변경하려면 JavaScript가 필요합니다.",
};
export const betaLabels = (locale: string) => (locale === "ko" ? ko : en);
export type BetaLabels = typeof en;
