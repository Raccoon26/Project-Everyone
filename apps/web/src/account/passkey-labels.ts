const english = {
  setup: "Create a new account with passkey setup",
  title: "Passkeys and sensitive actions",
  introduction:
    "A passkey verifies you on this device before sensitive account actions. Your device handles fingerprint, face or PIN verification.",
  first: "Register your first passkey",
  noSetup:
    "First passkey setup is available during new account creation. If you already have a recovery code, use it below.",
  purpose: "Action to verify",
  delete: "Delete this account",
  revoke: "Sign out all devices",
  add: "Add another passkey",
  remove: "Remove a passkey",
  verify: "Verify with a passkey",
  confirm: "I confirm this action for the account shown above.",
  execute: "Continue with the verified action",
  keys: "Registered passkeys",
  recoveryTitle: "Recover passkey access",
  recoveryHint:
    "Use your offline recovery code to register a replacement. This replaces previous passkeys and signs out other devices.",
  recoveryInput: "Recovery code",
  recover: "Register a replacement passkey",
  code: "Save this new recovery code securely. It is shown once and replaces any previous code.",
  hide: "Hide recovery code",
  review: "Request verified account deletion review",
  reviewHint:
    "If you cannot use a passkey or recovery code, request a review. An operator must independently verify ownership before deletion.",
  requested: "Deletion review requested. Reference",
  deletion:
    "Account deletion removes server learning records, notes, bookmarks, plans, assessments, review data, backups, sessions and registered authentication methods. Closed accounts cannot be accessed. Physical deletion may continue in the background and backup retention applies. Device learning records remain. Export your account backup before deletion if needed.",
  revocation:
    "All signed-in devices will be signed out. Account and device learning records stay available, and you can sign in again.",
  addition: "Register another passkey for this account.",
  removal: "Remove the selected passkey from this account.",
  verified: "Identity verified for this action for five minutes.",
  expired: "Verification expired. Verify again.",
  failed: "Verification did not complete. Try again or use a recovery method.",
  cancelled: "Verification cancelled or timed out. You can try again.",
  unsupported:
    "Passkeys are unavailable in this browser. Use a supported device or request a verified review.",
  working: "Waiting for device verification…",
  registered: "Passkey registered.",
  removed: "Passkey removed.",
  closed:
    "Your account is closed. Server deletion may continue in the background. Device records remain.",
};
const korean: typeof english = {
  setup: "신규 가입 및 패스키 설정",
  title: "패스키와 민감한 계정 작업",
  introduction:
    "민감한 계정 작업을 하기 전에 패스키로 본인을 확인합니다. 지문, 얼굴 또는 PIN 확인은 기기에서 처리됩니다.",
  first: "첫 패스키 등록",
  noSetup:
    "첫 패스키는 신규 가입 과정에서 설정할 수 있습니다. 복구 코드가 있다면 아래에서 사용하세요.",
  purpose: "본인 확인이 필요한 작업",
  delete: "이 계정 삭제",
  revoke: "모든 기기에서 로그아웃",
  add: "패스키 추가",
  remove: "패스키 제거",
  verify: "패스키로 본인 확인",
  confirm: "위에 표시된 계정에 이 작업을 실행하는 데 동의합니다.",
  execute: "확인된 작업 진행",
  keys: "등록된 패스키",
  recoveryTitle: "패스키 복구",
  recoveryHint:
    "보관한 복구 코드로 대체 패스키를 등록하세요. 이전 패스키를 교체하고 다른 기기는 로그아웃합니다.",
  recoveryInput: "복구 코드",
  recover: "대체 패스키 등록",
  code: "새 복구 코드를 안전하게 보관하세요. 한 번만 표시되며 이전 코드는 사용할 수 없게 됩니다.",
  hide: "복구 코드 숨기기",
  review: "본인 확인을 거치는 계정 삭제 요청",
  reviewHint:
    "패스키와 복구 코드를 모두 사용할 수 없다면 검토를 요청하세요. 운영자가 계정 소유권을 별도로 확인한 후 삭제할 수 있습니다.",
  requested: "계정 삭제 검토 요청 번호",
  deletion:
    "계정을 삭제하면 서버의 학습 기록, 노트, 북마크, 계획, 평가, 복습, 백업, 모든 세션과 인증 수단이 제거됩니다. 삭제된 계정은 이용할 수 없습니다. 실제 데이터 정리는 백그라운드에서 계속될 수 있으며 백업 보존 기간이 적용됩니다. 기기 학습 기록은 유지됩니다. 필요하다면 삭제 전에 계정 백업을 내보내세요.",
  revocation:
    "로그인한 모든 기기에서 로그아웃합니다. 계정과 기기의 학습 기록은 보존되며 다시 로그인할 수 있습니다.",
  addition: "이 계정에 새 패스키를 등록합니다.",
  removal: "이 계정에서 선택한 패스키를 제거합니다.",
  verified: "이 작업을 위한 본인 확인이 완료되었습니다. 5분 동안 유효합니다.",
  expired: "본인 확인이 만료되었습니다. 다시 확인해 주세요.",
  failed:
    "본인 확인을 완료하지 못했습니다. 다시 시도하거나 복구 방법을 이용해 주세요.",
  cancelled:
    "본인 확인이 취소되었거나 시간이 만료되었습니다. 다시 시도할 수 있습니다.",
  unsupported:
    "이 브라우저에서는 패스키를 사용할 수 없습니다. 지원 기기를 이용하거나 본인 확인 검토를 요청해 주세요.",
  working: "기기에서 본인 확인을 기다리고 있습니다…",
  registered: "패스키가 등록되었습니다.",
  removed: "패스키가 제거되었습니다.",
  closed:
    "계정이 삭제되었습니다. 서버 데이터 정리는 계속될 수 있습니다. 기기 기록은 유지됩니다.",
};
export const passkeyLabels = (locale: string) =>
  locale.toLowerCase().startsWith("ko") ? korean : english;
