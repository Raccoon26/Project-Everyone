export const states = {
  loading: { title: "불러오는 중", tone: "info" },
  empty: { title: "항목 없음", tone: "info" },
  error: { title: "오류", tone: "error" },
  offline: { title: "오프라인", tone: "warning" },
  permission: { title: "권한 필요", tone: "warning" },
  success: { title: "완료", tone: "success" },
} as const;
export type State = keyof typeof states;
