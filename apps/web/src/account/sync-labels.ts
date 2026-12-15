const en = {
  title: "Account sync",
  scope:
    "Sync learning activity, answers and scores, review records, plans, bookmarks, notes, goals and learning pathways. This includes private answers and notes. Review your device data before you continue.",
  consent:
    "I agree to sync this device's learning records with the account shown above.",
  copy: "Sync now or retry",
  export: "Download account backup",
  restore: "Merge account records into this device",
  restoreConsent:
    "I agree to add this account's records to the shared device history. Existing conflicting records stay in place.",
  conflicts: "Review conflicting records",
  keepDevice: "Use device version for this account",
  keepAccount: "Keep the account copy and leave this device alone",
  ready: "Ready to sync when you choose.",
  running: "Synchronizing…",
  complete: "Sync complete. Device records are available offline.",
  more: "Progress saved. Select the same action again to continue.",
  offline: "Offline. Device records are still available.",
  waiting: "Retry later. Saved progress will be resumed.",
  conflict:
    "Some records need your decision. Their original copies are preserved.",
  session: "The account session changed or expired. Sign in again.",
  upgrade: "Refresh the page to use the current sync version.",
  capacity:
    "Account or record storage limit reached. Device records are preserved.",
  service: "Sync is temporarily unavailable. Device records are preserved.",
  storage:
    "Device storage changed or is unavailable. Reopen the account page before continuing.",
  busy: "Sync is open in another tab. Try again after it finishes.",
  snapshot: "Account data changed during export. Start the export again.",
  exported: "Account backup ready.",
  restored: "Account records were merged into this device.",
  restoreError:
    "The merge could not finish. Your device records are preserved. Check for conflicting data.",
  missingConsent: "Confirm the selected operation to continue.",
};
const ko: typeof en = {
  title: "계정 동기화",
  scope:
    "학습 활동, 답안·성적, 오답·복습, 계획, 북마크, 노트, 목표와 학습 경로를 동기화합니다. 개인 답안과 노트도 전송되므로 동기화 전에 기기 기록을 확인하세요.",
  consent: "이 기기의 학습 기록을 위 계정과 동기화하는 데 동의합니다.",
  copy: "지금 동기화 또는 재시도",
  export: "계정 백업 내려받기",
  restore: "계정 기록을 이 기기에 병합",
  restoreConsent:
    "계정 기록을 이 공유 기기의 학습 기록에 추가하는 데 동의합니다. 충돌하는 기기 기록은 보존됩니다.",
  conflicts: "충돌 기록 확인",
  keepDevice: "기기 버전을 계정에 사용",
  keepAccount: "계정 버전 유지, 기기 기록 보존",
  ready: "원할 때 동기화할 수 있습니다.",
  running: "동기화 중…",
  complete:
    "동기화가 완료됐습니다. 오프라인에서도 기기 기록을 사용할 수 있습니다.",
  more: "진행 위치를 저장했습니다. 이어서 하려면 같은 작업을 다시 선택하세요.",
  offline: "오프라인입니다. 기기 기록을 계속 사용할 수 있습니다.",
  waiting: "잠시 후 다시 시도하세요. 저장한 위치에서 이어집니다.",
  conflict: "선택이 필요한 충돌 기록이 있습니다. 양쪽 사본을 보존했습니다.",
  session: "계정 세션이 만료되거나 변경됐습니다. 다시 로그인하세요.",
  upgrade: "현재 동기화 버전을 사용하려면 페이지를 새로 고치세요.",
  capacity: "계정 또는 기록 한도에 도달했습니다. 기기 기록을 보존했습니다.",
  service: "동기화 서비스를 잠시 사용할 수 없습니다. 기기 기록을 보존했습니다.",
  storage:
    "기기 저장소가 변경됐거나 사용할 수 없습니다. 계정 화면을 다시 연 뒤 시도하세요.",
  busy: "다른 탭에서 동기화 중입니다. 완료 후 다시 시도하세요.",
  snapshot:
    "내보내는 동안 계정 데이터가 변경됐습니다. 내보내기를 다시 시작하세요.",
  exported: "계정 백업을 준비했습니다.",
  restored: "계정 기록을 이 기기에 병합했습니다.",
  restoreError:
    "병합을 마치지 못했습니다. 기기 기록은 그대로 있습니다. 충돌을 확인하세요.",
  missingConsent: "계속하려면 선택한 작업을 확인하세요.",
};
export type SyncLabels = typeof en;
export const syncLabels = (locale: string) => (locale === "ko" ? ko : en);
