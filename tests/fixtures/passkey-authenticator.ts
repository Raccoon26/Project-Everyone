import { createPrivateKey, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { decode, encode, token } from "../../infrastructure/account/http.ts";

// Synthetic authenticator for local tests only, with actual ES256 signatures.
const utf8 = (value: string) => new TextEncoder().encode(value);
const combine = (...values: Uint8Array[]) =>
  new Uint8Array(Buffer.concat(values));
async function sha(value: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", value));
}
function countBytes(counter: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, counter);
  return b;
}

export async function reviewAuthenticator(origin: string) {
  const rpID = new URL(origin).hostname;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKey = createPrivateKey({
    key: { ...(await crypto.subtle.exportKey("jwk", pair.privateKey)) },
    format: "jwk",
  });
  const id = token();
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, decode(pub.x!)],
      [-3, decode(pub.y!)],
    ]),
  );
  const base = async (flags: number, counter: number, host = rpID) =>
    combine(await sha(utf8(host)), Uint8Array.of(flags), countBytes(counter));
  const client = (
    type: string,
    challenge: string,
    site = origin,
    crossOrigin = false,
  ) => utf8(JSON.stringify({ type, challenge, origin: site, crossOrigin }));
  return {
    id,
    async register(
      challenge: string,
      { uv = true, site = origin, host = rpID, format = "none" } = {},
    ) {
      const raw = decode(id);
      const data = combine(
        await base(uv ? 0x45 : 0x41, 0, host),
        new Uint8Array(16),
        Uint8Array.of(0, raw.length),
        raw,
        cose,
      );
      const attestation = isoCBOR.encode(
        new Map<string, string | Uint8Array | Map<string, never>>([
          ["fmt", format],
          ["attStmt", new Map<string, never>()],
          ["authData", data],
        ]),
      );
      return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          attestationObject: encode(attestation),
          clientDataJSON: encode(client("webauthn.create", challenge, site)),
        },
      };
    },
    async verify(
      challenge: string,
      counter: number,
      {
        uv = true,
        site = origin,
        host = rpID,
        crossOrigin = false,
        badSignature = false,
      } = {},
    ) {
      const data = await base(uv ? 0x05 : 0x01, counter, host);
      const json = client("webauthn.get", challenge, site, crossOrigin);
      const signature = new Uint8Array(
        sign("sha256", combine(data, await sha(json)), privateKey),
      );
      if (badSignature)
        signature[signature.length - 1] = signature[signature.length - 1]! ^ 1;
      return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          authenticatorData: encode(data),
          clientDataJSON: encode(json),
          signature: encode(signature),
        },
      };
    },
  };
}
