export function privacyLabels(locale: string) {
  const ko = locale.toLowerCase().startsWith("ko");
  return ko
    ? {
        title: "로그인할 수 없는 경우",
        introduction:
          "인증 수단을 분실했거나 로그인할 수 없으면 계정 복구 또는 삭제 검토를 요청할 수 있습니다. 요청 제출만으로 계정은 변경되지 않습니다.",
        kind: "요청 유형",
        recover: "계정 복구",
        delete: "계정 삭제",
        submit: "검토 요청 제출",
        key: "요청 확인 코드",
        keyHint:
          "제출 전에 확인 코드를 안전한 곳에 보관하세요. 이 코드로만 요청 상태를 확인할 수 있습니다. 비밀번호나 신분증을 입력하지 마세요.",
        contact:
          "요청 번호를 담당자에게 알려 본인 확인 방법을 안내받으세요. 확인 코드나 비밀번호는 보내지 마세요.",
        check: "처리 상태 확인",
        appeal: "재검토 요청",
        unavailable: "현재 요청 처리 서비스를 이용할 수 없습니다.",
        invalid: "확인 코드를 입력하세요.",
        received: "요청 번호",
        pending: "본인 확인 및 운영자 검토 대기",
        approved: "검토 승인, 처리 대기",
        rejected: "요청 거절",
        executing: "처리 중",
        completed: "처리 완료",
        "insufficient-evidence": "본인 확인 근거가 충분하지 않습니다.",
        "identity-mismatch": "본인 확인 정보가 일치하지 않습니다.",
        "google-access-required":
          "복구에는 기존 Google 계정 접근이 필요합니다.",
        duplicate: "중복 요청입니다.",
        "outside-scope": "해당 절차로 처리할 수 없는 요청입니다.",
      }
    : {
        title: "Unable to sign in?",
        introduction:
          "Request a review for account recovery or deletion if you have lost your authentication methods. Submitting a request does not change the account.",
        kind: "Request type",
        recover: "Account recovery",
        delete: "Account deletion",
        submit: "Submit for review",
        key: "Request status code",
        keyHint:
          "Keep this code somewhere safe before submitting. It is needed to check your request. Do not enter passwords or identity documents.",
        contact:
          "Contact the operator with your request ID for identity verification instructions. Do not send your status code or passwords.",
        check: "Check request status",
        appeal: "Request another review",
        unavailable: "The request service is currently unavailable.",
        invalid: "Enter the request status code.",
        received: "Request ID",
        pending: "Waiting for identity verification and review",
        approved: "Approved, action pending",
        rejected: "Request declined",
        executing: "Processing",
        completed: "Completed",
        "insufficient-evidence": "There is insufficient evidence of ownership.",
        "identity-mismatch": "The identity evidence does not match.",
        "google-access-required":
          "Recovery requires access to the original Google account.",
        duplicate: "This is a duplicate request.",
        "outside-scope":
          "This request cannot be processed through this procedure.",
      };
}
