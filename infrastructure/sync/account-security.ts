import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  decodeAttestationObject,
  decodeClientDataJSON,
} from "@simplewebauthn/server/helpers";
import { decode, digest, encode, token } from "../account/http.ts";
import type { SecurityStatus } from "../account/contracts.ts";
import { first, type Database, type Parameter } from "./db.ts";
import { purgeClosedAccount } from "./account-repository.ts";

const proofAge = 5 * 60_000;
const algorithms = [-7, -257];
const maximumCredentials = 8;
const purposes = ["add", "remove", "delete", "revoke"] as const;
type Purpose = (typeof purposes)[number];
type Owner = { account: string; session: string; now: number; setup?: string };
type Authority = { kind: "setup" | "proof" | "recovery"; key: string };
type Challenge = {
  challenge: string;
  expires: number;
  authority: Authority["kind"] | null;
  authority_key: string | null;
};
type Stored = {
  id: string;
  public_key: string;
  counter: number;
  created: number;
  last_used: number | null;
};

const active = `SELECT 1 FROM pe_sessions s JOIN pe_accounts a ON a.id=s.account
 WHERE s.account=? AND s.key=? AND s.expires>? AND s.idle_until>? AND a.deleted_at IS NULL`;
const activeArgs = (owner: Owner) =>
  [owner.account, owner.session, owner.now, owner.now] as const;
const fail = (status = 403) => ({ status, data: { error: "verification" } });
const ok = (data: unknown) => ({ status: 200, data });
const isToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
const purposeOf = (value: unknown) => purposes.find((p) => p === value);
const idOf = (value: unknown): string | undefined =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,1400}$/u.test(value)
    ? value
    : undefined;
const userId = (account: string) => new TextEncoder().encode(account);

function authorityCondition(
  owner: Owner,
  authority: Authority,
): { sql: string; values: Parameter[] } {
  if (authority.kind === "setup")
    return {
      sql: "SELECT 1 FROM pe_setup_grants WHERE account=? AND session=? AND secret=? AND expires>? AND NOT EXISTS(SELECT 1 FROM pe_passkeys WHERE account=?)",
      values: [
        owner.account,
        owner.session,
        authority.key,
        owner.now,
        owner.account,
      ],
    };
  if (authority.kind === "proof")
    return {
      sql: "SELECT 1 FROM pe_security_proofs WHERE account=? AND session=? AND id=? AND purpose='add' AND expires>?",
      values: [owner.account, owner.session, authority.key, owner.now],
    };
  return {
    sql: "SELECT 1 FROM pe_recovery WHERE account=? AND code_hash=? AND (expires IS NULL OR expires>?)",
    values: [owner.account, authority.key, owner.now],
  };
}

function clientData(
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
) {
  if (
    !response ||
    response.type !== "public-key" ||
    !idOf(response.id) ||
    response.rawId !== response.id
  )
    throw Error("Invalid credential");
  const parsed = decodeClientDataJSON(response.response.clientDataJSON);
  if (parsed.crossOrigin === true || parsed.topOrigin !== undefined)
    throw Error("Cross-origin credentials are unavailable");
  if (!isToken(parsed.challenge)) throw Error("Invalid challenge");
  return parsed;
}

export function accountSecurity(
  db: Database,
  origin: string,
  clock = Date.now,
  journal?: Database,
) {
  const rpID = new URL(origin).hostname;
  const list = async (account: string) =>
    (
      await db
        .prepare(
          "SELECT id,public_key,counter,created,last_used FROM pe_passkeys WHERE account=? ORDER BY created,id LIMIT 8",
        )
        .bind(account)
        .all<Stored>()
    ).results;
  async function status(owner: Owner): Promise<SecurityStatus> {
    type StatusRow = Stored & {
      setup: number;
      backup: number;
      reference: string | null;
    };
    const [credentials, settings] = await db.batch<StatusRow>([
      db
        .prepare(
          "SELECT id,created,last_used FROM pe_passkeys WHERE account=? ORDER BY created,id LIMIT 8",
        )
        .bind(owner.account),
      db
        .prepare(
          `SELECT EXISTS(SELECT 1 FROM pe_setup_grants WHERE account=? AND session=? AND secret=? AND expires>?) AS setup,
        EXISTS(SELECT 1 FROM pe_recovery WHERE account=? AND (expires IS NULL OR expires>?)) AS backup,
        (SELECT reference FROM pe_privacy_requests WHERE account=?) AS reference`,
        )
        .bind(
          owner.account,
          owner.session,
          owner.setup ?? null,
          owner.now,
          owner.account,
          owner.now,
          owner.account,
        ),
    ]);
    const keys = credentials!.results;
    const state = settings!.results[0]!;
    return {
      credentials: keys.map(({ id, created, last_used }) => ({
        id,
        created,
        lastUsed: last_used,
      })),
      canSetup: Boolean(state.setup) && keys.length === 0,
      hasRecovery: Boolean(state.backup),
      ...(state.reference && { privacyRequest: state.reference }),
    };
  }
  async function addChallenge(
    owner: Owner,
    challenge: string,
    purpose: Purpose | "register",
    authority?: Authority,
  ) {
    // One pending challenge for each session and purpose; new issuance replaces the old one.
    const result = await db
      .prepare(
        `INSERT INTO pe_security_challenges(challenge,account,session,purpose,authority,authority_key,expires)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS (${active})
      ON CONFLICT(session,purpose) DO UPDATE SET challenge=excluded.challenge,authority=excluded.authority,authority_key=excluded.authority_key,expires=excluded.expires
      RETURNING challenge`,
      )
      .bind(
        challenge,
        owner.account,
        owner.session,
        purpose,
        authority?.kind ?? null,
        authority?.key ?? null,
        owner.now + proofAge,
        ...activeArgs(owner),
      )
      .all();
    return result.results.length === 1;
  }
  async function consume(
    owner: Owner,
    challenge: string,
    purpose: Purpose | "register",
  ) {
    return first<Challenge>(
      db
        .prepare(
          `DELETE FROM pe_security_challenges WHERE challenge=? AND account=? AND session=? AND purpose=? AND expires>? AND EXISTS(${active})
      RETURNING challenge,expires,authority,authority_key`,
        )
        .bind(
          challenge,
          owner.account,
          owner.session,
          purpose,
          owner.now,
          ...activeArgs(owner),
        ),
    );
  }
  async function authorityFor(
    owner: Owner,
    body: Record<string, unknown>,
  ): Promise<Authority | undefined> {
    const candidates: Authority[] = [];
    if (owner.setup) candidates.push({ kind: "setup", key: owner.setup });
    if (isToken(body.proof))
      candidates.push({ kind: "proof", key: await digest(body.proof) });
    if (isToken(body.recovery))
      candidates.push({ kind: "recovery", key: await digest(body.recovery) });
    for (const candidate of candidates) {
      const condition = authorityCondition(owner, candidate);
      if (await first(db.prepare(condition.sql).bind(...condition.values)))
        return candidate;
    }
  }
  async function registerStart(owner: Owner, body: Record<string, unknown>) {
    const authority = await authorityFor(owner, body);
    if (!authority) return fail();
    const keys = await list(owner.account);
    if (keys.length >= maximumCredentials && authority.kind !== "recovery")
      return fail(409);
    const options = await generateRegistrationOptions({
      rpName: "Project Everyone",
      rpID,
      userID: userId(owner.account),
      userName: owner.account,
      userDisplayName: "Project Everyone",
      challenge: decode(token()),
      timeout: 120_000,
      attestationType: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      supportedAlgorithmIDs: algorithms,
      excludeCredentials: keys.map(({ id }) => ({ id })),
    });
    return (await addChallenge(owner, options.challenge, "register", authority))
      ? ok(options)
      : fail();
  }
  async function registerFinish(owner: Owner, body: Record<string, unknown>) {
    const response = body.credential as RegistrationResponseJSON;
    const data = clientData(response);
    const pending = await consume(owner, data.challenge, "register");
    if (!pending?.authority || !pending.authority_key) return fail();
    const authority: Authority = {
      kind: pending.authority,
      key: pending.authority_key,
    };
    if (authority.kind === "setup" && owner.setup !== authority.key)
      return fail();
    // Only privacy-preserving none attestation. Reject certificate/metadata
    // paths before invoking the library, including malformed attStmt.
    const attestation = decodeAttestationObject(
      decode(response.response.attestationObject),
    );
    if (
      attestation.get("fmt") !== "none" ||
      attestation.get("attStmt").size !== 0
    )
      return fail();
    const verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserPresence: true,
      requireUserVerification: true,
      supportedAlgorithmIDs: algorithms,
    });
    if (!verified.verified || !verified.registrationInfo.userVerified)
      return fail();
    const issued = clock();
    if (issued < owner.now || pending.expires <= issued) return fail();
    owner = { ...owner, now: issued };
    const credential = verified.registrationInfo.credential;
    const recovery = token();
    const recoveryHash = await digest(recovery);
    const marker = token();
    const auth = authorityCondition(owner, authority);
    const markerCheck =
      "EXISTS(SELECT 1 FROM pe_passkeys WHERE id=? AND account=? AND registration=?)";
    const markerValues = [credential.id, owner.account, marker] as const;
    const result = await db.batch([
      db
        .prepare(
          `INSERT INTO pe_passkeys(id,account,public_key,counter,created,registration)
        SELECT ?,?,?,?,?,? WHERE EXISTS(${active}) AND EXISTS(${auth.sql})
        AND (?='recovery' OR (SELECT count(*) FROM pe_passkeys WHERE account=?)<?)
        RETURNING id`,
        )
        .bind(
          credential.id,
          owner.account,
          encode(credential.publicKey),
          credential.counter,
          owner.now,
          marker,
          ...activeArgs(owner),
          ...auth.values,
          authority.kind,
          owner.account,
          maximumCredentials,
        ),
      db
        .prepare(
          `INSERT INTO pe_recovery(account,code_hash,created) SELECT ?,?,? WHERE ${markerCheck}
          ON CONFLICT(account) DO UPDATE SET code_hash=excluded.code_hash,created=excluded.created,expires=NULL,operator_case=NULL`,
        )
        .bind(owner.account, recoveryHash, owner.now, ...markerValues),
      db
        .prepare(
          `DELETE FROM pe_setup_grants WHERE account=? AND ${markerCheck}`,
        )
        .bind(owner.account, ...markerValues),
      ...(authority.kind === "proof"
        ? [
            db
              .prepare(
                `DELETE FROM pe_security_proofs WHERE id=? AND ${markerCheck}`,
              )
              .bind(authority.key, ...markerValues),
          ]
        : []),
      ...(authority.kind === "recovery"
        ? [
            db
              .prepare(
                `DELETE FROM pe_passkeys WHERE account=? AND id<>? AND ${markerCheck}`,
              )
              .bind(owner.account, credential.id, ...markerValues),
            db
              .prepare(
                `DELETE FROM pe_flows WHERE session_key IN (SELECT key FROM pe_sessions WHERE account=? AND key<>?) AND ${markerCheck}`,
              )
              .bind(owner.account, owner.session, ...markerValues),
            db
              .prepare(
                `DELETE FROM pe_sessions WHERE account=? AND key<>? AND ${markerCheck}`,
              )
              .bind(owner.account, owner.session, ...markerValues),
          ]
        : []),
    ]);
    if (result[0]?.results.length !== 1) return fail();
    return ok({ recovery });
  }
  async function verifyStart(owner: Owner, purpose: Purpose) {
    const keys = await list(owner.account);
    if (!keys.length) return fail();
    const options = await generateAuthenticationOptions({
      rpID,
      challenge: decode(token()),
      timeout: 120_000,
      userVerification: "required",
      allowCredentials: keys.map(({ id }) => ({ id })),
    });
    return (await addChallenge(owner, options.challenge, purpose))
      ? ok(options)
      : fail();
  }
  async function verifyFinish(
    owner: Owner,
    purpose: Purpose,
    body: Record<string, unknown>,
  ) {
    const response = body.credential as AuthenticationResponseJSON;
    const data = clientData(response);
    const pending = await consume(owner, data.challenge, purpose);
    if (!pending) return fail();
    if (
      response.response.userHandle &&
      response.response.userHandle !== encode(userId(owner.account))
    )
      return fail();
    const key = await first<Stored>(
      db
        .prepare(
          "SELECT id,public_key,counter,created,last_used FROM pe_passkeys WHERE account=? AND id=?",
        )
        .bind(owner.account, response.id),
    );
    if (!key) return fail();
    const verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: key.id,
        publicKey: decode(key.public_key),
        counter: key.counter,
      },
      requireUserVerification: true,
    });
    if (!verified.verified || !verified.authenticationInfo.userVerified)
      return fail();
    const proof = token();
    const id = await digest(proof);
    // Server time, not clientData, establishes the proof lifetime.
    const issued = clock();
    if (issued < owner.now || pending.expires <= issued) return fail();
    const currentOwner = { ...owner, now: issued };
    const result = await db.batch([
      db
        .prepare(
          `INSERT INTO pe_security_proofs(id,account,session,credential,purpose,method,verified_at,issued,expires)
        SELECT ?,?,?,?,?,'passkey',?,?,? WHERE EXISTS(${active})
        AND EXISTS(SELECT 1 FROM pe_passkeys WHERE account=? AND id=? AND counter=?)
        ON CONFLICT(session,purpose) DO UPDATE SET id=excluded.id,credential=excluded.credential,verified_at=excluded.verified_at,issued=excluded.issued,expires=excluded.expires
        RETURNING id`,
        )
        .bind(
          id,
          owner.account,
          owner.session,
          key.id,
          purpose,
          issued,
          issued,
          issued + proofAge,
          ...activeArgs(currentOwner),
          owner.account,
          key.id,
          key.counter,
        ),
      db
        .prepare(
          "UPDATE pe_passkeys SET counter=?,last_used=? WHERE account=? AND id=? AND EXISTS(SELECT 1 FROM pe_security_proofs WHERE id=?)",
        )
        .bind(
          verified.authenticationInfo.newCounter,
          issued,
          owner.account,
          key.id,
          id,
        ),
    ]);
    return result[0]?.results.length === 1
      ? ok({ proof, purpose, expires: issued + proofAge })
      : fail();
  }
  async function remove(owner: Owner, body: Record<string, unknown>) {
    if (
      !isToken(body.proof) ||
      !idOf(body.credentialId) ||
      body.confirm !== "remove"
    )
      return fail();
    const id = await digest(body.proof);
    const result = await db.batch([
      db
        .prepare(
          `DELETE FROM pe_passkeys WHERE account=? AND id=? AND (SELECT count(*) FROM pe_passkeys WHERE account=?)>1
        AND EXISTS(${active}) AND EXISTS(SELECT 1 FROM pe_security_proofs WHERE id=? AND account=? AND session=? AND purpose='remove' AND expires>?) RETURNING id`,
        )
        .bind(
          owner.account,
          body.credentialId as string,
          owner.account,
          ...activeArgs(owner),
          id,
          owner.account,
          owner.session,
          owner.now,
        ),
      db
        .prepare(
          "DELETE FROM pe_security_proofs WHERE id=? AND account=? AND session=? AND purpose='remove'",
        )
        .bind(id, owner.account, owner.session),
    ]);
    return result[0]?.results.length === 1 ? ok({}) : fail();
  }
  async function privacyRequest(owner: Owner) {
    const ref = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO pe_privacy_requests(account,reference,requested,status)
      SELECT ?,?,?,'awaiting_review' WHERE EXISTS (${active}) ON CONFLICT(account) DO NOTHING`,
      )
      .bind(owner.account, ref, owner.now, ...activeArgs(owner))
      .all();
    const row = await first<{ reference: string }>(
      db
        .prepare("SELECT reference FROM pe_privacy_requests WHERE account=?")
        .bind(owner.account),
    );
    return row ? ok(row) : fail();
  }
  return {
    status,
    async handle(route: string, body: Record<string, unknown>, owner: Owner) {
      const purpose = purposeOf(body.purpose);
      switch (route) {
        case "register/start":
          return registerStart(owner, body);
        case "register/finish":
          return registerFinish(owner, body);
        case "verify/start":
          return purpose ? verifyStart(owner, purpose) : fail(400);
        case "verify/finish":
          return purpose ? verifyFinish(owner, purpose, body) : fail(400);
        case "remove":
          return remove(owner, body);
        case "privacy-request":
          return body.confirm === "request" ? privacyRequest(owner) : fail(400);
        default:
          return fail(404);
      }
    },
    async purge(account: string, now: number) {
      // A failed cleanup preserves the logically closed account for the
      // recurring bounded purge. It cannot reactivate the old identity.
      try {
        await purgeClosedAccount(db, now, account, journal);
      } catch {
        /* retry scheduled */
      }
    },
  };
}

export type AccountSecurity = ReturnType<typeof accountSecurity>;
