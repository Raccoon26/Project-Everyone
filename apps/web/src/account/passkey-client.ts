import { decode, encode } from "../../../../infrastructure/account/http.ts";

const buffers = (
  ids?: { id: string; type?: string; transports?: AuthenticatorTransport[] }[],
) =>
  ids?.map(({ id, transports }) => ({
    id: decode(id),
    type: "public-key" as const,
    transports,
  }));
export function passkeysAvailable() {
  return (
    globalThis.isSecureContext &&
    "PublicKeyCredential" in globalThis &&
    Boolean(navigator.credentials)
  );
}
function base64(value: ArrayBuffer) {
  return encode(new Uint8Array(value));
}
export async function createPasskey(json: Record<string, unknown>) {
  const parsed = json as unknown as Omit<
    PublicKeyCredentialCreationOptions,
    "challenge" | "user" | "excludeCredentials"
  > & {
    challenge: string;
    user: { id: string; name: string; displayName: string };
    excludeCredentials?: {
      id: string;
      transports?: AuthenticatorTransport[];
    }[];
  };
  const options = {
    ...parsed,
    challenge: decode(parsed.challenge),
    user: { ...parsed.user, id: decode(parsed.user.id) },
    excludeCredentials: buffers(parsed.excludeCredentials),
  };
  const credential = (await navigator.credentials.create({
    publicKey: options,
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No credential", "NotAllowedError");
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    id: credential.id,
    rawId: base64(credential.rawId),
    type: credential.type,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: base64(response.clientDataJSON),
      attestationObject: base64(response.attestationObject),
      transports: response.getTransports?.() ?? [],
    },
  };
}
export async function verifyPasskey(json: Record<string, unknown>) {
  const parsed = json as unknown as Omit<
    PublicKeyCredentialRequestOptions,
    "challenge" | "allowCredentials"
  > & {
    challenge: string;
    allowCredentials?: { id: string; transports?: AuthenticatorTransport[] }[];
  };
  const options = {
    ...parsed,
    challenge: decode(parsed.challenge),
    allowCredentials: buffers(parsed.allowCredentials),
  };
  const credential = (await navigator.credentials.get({
    publicKey: options,
  })) as PublicKeyCredential | null;
  if (!credential) throw new DOMException("No credential", "NotAllowedError");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: base64(credential.rawId),
    type: credential.type,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: base64(response.clientDataJSON),
      authenticatorData: base64(response.authenticatorData),
      signature: base64(response.signature),
      ...(response.userHandle && { userHandle: base64(response.userHandle) }),
    },
  };
}
