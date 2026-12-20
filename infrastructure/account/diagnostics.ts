export const callbackStages = [
  "callback_received",
  "state_validation_failed",
  "state_validated",
  "pkce_exchange_failed",
  "token_exchange_failed",
  "token_exchange_completed",
  "id_token_validation_failed",
  "id_token_validation_completed",
  "account_lookup_failed",
  "account_create_failed",
  "session_write_failed",
  "session_cookie_failed",
  "session_written",
  "callback_completed",
] as const;
export type CallbackStage = (typeof callbackStages)[number];

export const callbackReasons = [
  "missing_or_mismatched_state",
  "missing_or_expired_flow",
  "provider_denied_or_missing_code",
  "invalid_verifier",
  "invalid_redirect_uri",
  "provider_network",
  "invalid_grant",
  "invalid_client",
  "redirect_uri_mismatch",
  "invalid_request",
  "access_denied",
  "temporarily_unavailable",
  "other_provider_error",
  "invalid_token_response",
  "signing_key_unavailable",
  "invalid_identity_token",
  "invalid_signature",
  "invalid_claims",
  "fresh_proof_required",
  "fresh_proof_missing",
  "fresh_proof_stale",
  "account_switch_denied",
  "database_failure",
  "atomic_account_session_failed",
  "session_unavailable",
  "invalid_cookie_response",
] as const;
export type CallbackReason = (typeof callbackReasons)[number];
export type CallbackEvent = {
  correlation: string;
  at: number;
  stage: CallbackStage;
  reason?: CallbackReason;
  status?: number;
};
export type CallbackReporter = (
  stage: CallbackStage,
  reason?: CallbackReason,
  status?: number,
) => Promise<void>;
export type CallbackDiagnostic = (event: CallbackEvent) => Promise<void>;

export function callbackReporter(
  sink: CallbackDiagnostic | undefined,
  now: () => number,
): CallbackReporter {
  const correlation = crypto.randomUUID();
  return async (stage, reason, status) => {
    if (!sink) return;
    // A failed diagnostic write must never change authentication behavior.
    try {
      if (
        !callbackStages.includes(stage) ||
        (reason !== undefined && !callbackReasons.includes(reason))
      )
        return;
      await sink({
        correlation,
        at: now(),
        stage,
        ...(reason ? { reason } : {}),
        ...(Number.isInteger(status) && status! >= 100 && status! <= 599
          ? { status }
          : {}),
      });
    } catch {
      // No provider response, exception, URL, cookies or identifiers are logged.
    }
  };
}
