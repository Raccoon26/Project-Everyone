const en = {
  title: "Sign in or create an account",
  heading: "Connect your learning records",
  optional:
    "Sign-in is optional. Learning and records on this device are available to everyone.",
  guest: "Continue learning without signing in",
  data: "Manage records on this device",
  google: "Continue with Google",
  reviewProvider: "Continue with a review account",
  review:
    "This review uses synthetic accounts. Transfers are cleared when the review server stops.",
  consent:
    "Signing in shares your provider account identifier. Learning records are only sent after you review and confirm a transfer.",
  recoveryTitle: "Account recovery and shared devices",
  recovery:
    "Recover access through your Google account. On a shared browser, sign out and use device data settings to manage any records you have left there.",
  guardian:
    "Learners can study without creating an account. Before connecting an account managed by a parent, guardian or school, check who can access it.",
  googleRecovery: "Recover your Google account",
  account: "Your account",
  accountRef: "Account reference",
  signOut: "Sign out on this device",
  signOutLocal: "Signing out keeps device records and backups.",
  transfer: "Copy learning records to this account",
  transferHint:
    "Preview the records on this device or select a Project Everyone JSONL backup. Backups may contain answers and private notes.",
  previewDevice: "Preview device records",
  selectFile: "Or choose a JSONL backup",
  previewFile: "Preview selected backup",
  preview: "Transfer preview",
  records: "Records",
  bytes: "Bytes",
  confirmTransfer: "Copy this selection",
  cancel: "Cancel",
  stored: "Account transfers",
  download: "Download transfer",
  privateActions: "Session and account management",
  verify: "Verify this account again",
  sensitive:
    "Verification is required before signing out all devices or deleting this account.",
  revoke: "Sign out all devices",
  remove: "Delete this account and its transfers",
  confirmAccount:
    "I confirm this action for the account shown above. Device data stays on this device.",
  loading: "Checking account status…",
  sessionFailed:
    "Account service is unavailable. You can continue learning on this device.",
  loginFailed:
    "Sign-in or account verification did not complete. Try again to continue.",
  signedOut: "Signed out. Device records are still available.",
  deleted:
    "The account and its transfers were deleted. Device records are still available.",
  prepared: "The preview is ready. Review the destination before copying.",
  transferred:
    "The account confirmed the copy. Device records are still available.",
  empty: "There are no records to copy in this selection.",
  tooLarge:
    "This transfer is too large. Export a narrower backup from device data settings and try again.",
  transferFailed:
    "The copy could not be confirmed. Device records are still available.",
  actionFailed: "The requested account action did not complete.",
};
const ko: typeof en = {
  title: "로그인 및 회원가입",
  heading: "나의 학습 기록을 연결하세요",
  optional:
    "로그인은 선택 사항입니다. 누구나 이 기기에서 학습하고 기록을 관리할 수 있습니다.",
  guest: "로그인 없이 학습하기",
  data: "이 기기의 기록 관리",
  google: "Google 계정으로 계속",
  reviewProvider: "검토 계정으로 계속",
  review:
    "이 검토 환경은 합성 계정을 사용합니다. 검토 서버를 종료하면 이전 사본이 삭제됩니다.",
  consent:
    "로그인하면 제공업체의 계정 식별자를 전달받습니다. 학습 기록은 사용자가 이전 내용을 확인하고 동의한 뒤에만 전송합니다.",
  recoveryTitle: "계정 복구와 공유 기기",
  recovery:
    "계정 접근은 Google에서 복구합니다. 공유 브라우저에서는 로그아웃한 뒤 기기에 남은 기록을 데이터 관리에서 확인하세요.",
  guardian:
    "계정 없이도 학습할 수 있습니다. 보호자나 학교에서 관리하는 계정을 연결하기 전에 접근 권한을 확인하세요.",
  googleRecovery: "Google 계정 복구",
  account: "나의 계정",
  accountRef: "계정 참조 ID",
  signOut: "이 기기에서 로그아웃",
  signOutLocal: "로그아웃해도 이 기기의 기록과 백업은 보관됩니다.",
  transfer: "이 계정으로 학습 기록 복사",
  transferHint:
    "이 기기의 기록을 미리 보거나 Project Everyone JSONL 백업을 선택하세요. 백업에는 답안과 개인 노트가 포함될 수 있습니다.",
  previewDevice: "이 기기 기록 미리 보기",
  selectFile: "또는 JSONL 백업 선택",
  previewFile: "선택한 백업 미리 보기",
  preview: "이전 미리 보기",
  records: "기록",
  bytes: "바이트",
  confirmTransfer: "이 기록 복사",
  cancel: "취소",
  stored: "계정에 복사한 기록",
  download: "이전한 기록 내려받기",
  privateActions: "세션 및 계정 관리",
  verify: "이 계정 다시 확인",
  sensitive:
    "모든 기기에서 로그아웃하거나 이 계정을 삭제하려면 본인 확인이 필요합니다.",
  revoke: "모든 기기에서 로그아웃",
  remove: "이 계정과 이전 기록 삭제",
  confirmAccount:
    "위의 계정에 이 작업을 적용하는 데 동의합니다. 기기 기록은 이 기기에 남습니다.",
  loading: "계정 상태 확인 중…",
  sessionFailed:
    "계정 서비스에 접속할 수 없습니다. 이 기기에서 학습을 계속할 수 있습니다.",
  loginFailed:
    "로그인 또는 본인 확인을 마치지 못했습니다. 다시 시도할 수 있습니다.",
  signedOut: "로그아웃했습니다. 기기 기록을 계속 사용할 수 있습니다.",
  deleted:
    "계정과 이전 사본을 삭제했습니다. 기기 기록을 계속 사용할 수 있습니다.",
  prepared: "미리 보기가 준비됐습니다. 복사하기 전에 대상 계정을 확인하세요.",
  transferred:
    "계정에서 복사를 확인했습니다. 기기 기록을 계속 사용할 수 있습니다.",
  empty: "선택한 범위에 복사할 기록이 없습니다.",
  tooLarge:
    "이전할 기록이 너무 큽니다. 기기 데이터 관리에서 더 좁은 범위의 백업을 내보낸 뒤 시도하세요.",
  transferFailed:
    "복사를 확인하지 못했습니다. 기기 기록을 계속 사용할 수 있습니다.",
  actionFailed: "요청한 계정 작업을 마치지 못했습니다.",
};

export type AccountLabels = typeof en;
export function accountLabels(locale: string) {
  return locale === "ko" ? ko : en;
}
