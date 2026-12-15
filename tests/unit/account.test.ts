import { describe, expect, it } from "vitest";
import { createAccountService } from "../../infrastructure/account/service.ts";
import {
  accountPath,
  transferLimit,
  type AccountStatus,
} from "../../infrastructure/account/contracts.ts";
import type { IdentityProvider } from "../../infrastructure/account/oidc.ts";
import { Progress } from "../../packages/progress-engine/src/progress.ts";
import { memoryStore } from "../../packages/progress-engine/src/store.ts";
import {
  type RecordOf,
  stamp,
} from "../../packages/progress-engine/src/model.ts";
import {
  exportBackup,
  inspectBackup,
} from "../../packages/progress-engine/src/backup.ts";

const origin = "https://practice.example";
const sessionCookie = "__Host-pe_session";

function fixture() {
  let time = Date.UTC(2026, 0, 1);
  let issued: number | undefined = time;
  const provider: IdentityProvider = {
    authorization(params) {
      const target = new URL("https://provider.example/sign-in");
      target.search = params.toString();
      return target;
    },
    async exchange({ code }) {
      return {
        issuer: "https://provider.example",
        subject: code,
        authenticatedAt: issued,
      };
    },
  };
  const service = createAccountService(origin, provider, { now: () => time });
  return {
    service,
    advance: (ms: number) => {
      time += ms;
    },
    authentication: (when?: number) => {
      issued = when;
    },
    now: () => time,
  };
}
type Service = ReturnType<typeof createAccountService>;
type Member = Extract<AccountStatus, { account: string }>;

function api(service: Service, route: string, options: RequestInit = {}) {
  return service(new Request(origin + accountPath + route, options));
}
async function post(
  service: Service,
  route: string,
  value: object,
  cookie?: string,
  auth?: Member,
) {
  return api(service, route, {
    method: "POST",
    body: JSON.stringify(value),
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      ...(auth ? { "X-Account-CSRF": auth.csrf } : {}),
    },
  });
}
function cookies(response: Response, name: string) {
  return response.headers
    .getSetCookie()
    .find((value) => value.startsWith(name + "="));
}
async function start(
  service: Service,
  returnTo: string,
  cookie?: string,
  auth?: Member,
) {
  const result = await post(
    service,
    "start",
    { returnTo, confirm: true },
    cookie,
    auth,
  );
  expect(result.status).toBe(200);
  const { location } = (await result.json()) as { location: string };
  const params = new URL(location).searchParams;
  const flow = cookies(result, "__Host-pe_flow")!;
  expect(flow).toContain("HttpOnly; SameSite=Lax; Secure");
  expect(params.get("scope")).toBe("openid");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  expect(params.has("max_age")).toBe(Boolean(auth));
  const query = new URLSearchParams({ state: params.get("state")! });
  return { flow: flow.split(";")[0]!, query };
}
function callback(
  service: Service,
  flow: Awaited<ReturnType<typeof start>>,
  code: string,
  cookie?: string,
) {
  flow.query.set("code", code);
  return api(service, "callback?" + flow.query, {
    headers: { Cookie: [flow.flow, cookie].filter(Boolean).join("; ") },
  });
}
async function status(service: Service, cookie?: string) {
  const result = await api(service, "session", {
    headers: cookie ? { Cookie: cookie } : {},
  });
  expect(result.headers.get("cache-control")).toBe("no-store");
  return (await result.json()) as AccountStatus;
}
async function signIn(service: Service, code: string) {
  const flow = await start(service, "/ko/login/");
  const result = await callback(service, flow, code);
  const value = cookies(result, sessionCookie)!;
  expect(value).toContain("HttpOnly; SameSite=Lax; Secure");
  const cookie = value.split(";")[0]!;
  const member = await status(service, cookie);
  expect(member.account).not.toBeNull();
  return { cookie, member: member as Member };
}

describe("optional account boundary", () => {
  it("copies exact revisions across the 22 initial fields and an additional field without changing learning contexts", async () => {
    const local = await Progress.open(memoryStore());
    const now = Date.UTC(2026, 0, 1);
    const regions = [
      { country: "KR", subdivision: "KR-11" },
      { country: "JP", subdivision: "JP-13" },
      { country: "NZ", subdivision: "NZ-AUK" },
    ];
    const records: RecordOf<"note">[] = Array.from(
      { length: 23 },
      (_, index) => {
        const region = regions[index % regions.length]!;
        return {
          ...stamp(
            {
              ...region,
              discipline:
                index < 22
                  ? "discipline:" + String(index + 1).padStart(2, "0")
                  : "discipline:synthetic-23",
              level: index % 10,
              ui: "ko",
              explanation: "en",
              target: "ja",
              support: "ar",
              curriculum: {
                id: "curriculum:synthetic-" + region.country.toLowerCase(),
                revision: 3,
              },
            },
            now + index,
            "UTC",
          ),
          kind: "note",
          id: crypto.randomUUID(),
          title: "Synthetic context",
          body: "Review only",
          tags: ["synthetic"],
          created: now,
          content: { id: "concept:synthetic-account", revision: 2 },
        };
      },
    );
    await local.importRows(records, false);
    const output = await inspectBackup(
      new Blob([await exportBackup(local, undefined, transferLimit)]),
    );
    const copied = output.records.filter((record) => record.kind === "note");
    expect(copied).toHaveLength(records.length);
    expect(copied).toEqual(expect.arrayContaining(records));
    await expect(exportBackup(local, undefined, 2200)).rejects.toThrow(
      "narrower export scope",
    );
    expect(
      (await local.query({ kind: "note", limit: 24 })).records,
    ).toHaveLength(records.length);
  });
  it("uses guest by default, binds the callback to the browser, and bounds return destinations", async () => {
    const { service } = fixture();
    expect(await status(service)).toEqual({ account: null });
    expect((await post(service, "start", { confirm: false })).status).toBe(400);
    const flow = await start(service, "/outside");
    const wrongBrowser = await api(
      service,
      "callback?" + flow.query + "&code=learner-a",
    );
    expect(wrongBrowser.headers.get("location")).toBe("/login/?account=failed");
    const signed = await callback(service, flow, "learner-a");
    expect(signed.headers.get("location")).toBe("/login/");
    const repeated = await callback(service, flow, "learner-a");
    expect(repeated.headers.get("location")).toBe("/login/?account=failed");
  });

  it("charges the preview byte budget once per emitted row across snapshot pages", async () => {
    const local = await Progress.open(memoryStore());
    const now = Date.UTC(2026, 0, 1);
    const notes: RecordOf<"note">[] = Array.from(
      { length: 1250 },
      (_, index) => ({
        ...stamp({}, now + index, "UTC"),
        kind: "note",
        id: crypto.randomUUID(),
        title: "Synthetic multi-page record",
        body: "Use the size of the emitted JSONL only.",
        tags: [],
        created: now,
      }),
    );
    await local.importRows(notes, false);
    const complete = await exportBackup(local);
    const size = new Blob([complete]).size;
    const bounded = await exportBackup(local, undefined, size + 2048);
    const inspected = await inspectBackup(new Blob([bounded]));
    expect(inspected.counts.note).toBe(1250);
  });

  it("requires same-origin consent and the session token for state changes", async () => {
    const { service } = fixture();
    const { cookie, member } = await signIn(service, "learner-a");
    expect(
      (await api(service, "logout", { headers: { Cookie: cookie } })).status,
    ).toBe(405);
    expect((await post(service, "logout", {}, cookie)).status).toBe(403);
    expect(
      (
        await api(service, "logout", {
          method: "POST",
          headers: {
            Origin: "https://another.example",
            Cookie: cookie,
            "X-Account-CSRF": member.csrf,
          },
        })
      ).status,
    ).toBe(403);
    expect((await post(service, "logout", {}, cookie, member)).status).toBe(
      200,
    );
    expect(await status(service, cookie)).toEqual({ account: null });
  });

  it("expires abandoned flows and idle sessions independently", async () => {
    const { service, advance } = fixture();
    const flow = await start(service, "/en/login/");
    advance(5 * 60_000);
    expect(
      (await callback(service, flow, "learner-a")).headers.get("location"),
    ).toContain("failed");
    const { cookie } = await signIn(service, "learner-a");
    advance(30 * 60_000);
    expect(await status(service, cookie)).toEqual({ account: null });
  });

  it("rotates the current session and revokes other devices after fresh proof of the same identity", async () => {
    const { service, authentication, now } = fixture();
    const first = await signIn(service, "learner-a");
    const second = await signIn(service, "learner-a");
    expect(second.member.account).toBe(first.member.account);
    expect(
      (
        await post(
          service,
          "revoke",
          { confirm: "revoke", account: first.member.account },
          first.cookie,
          first.member,
        )
      ).status,
    ).toBe(403);
    const foreign = await start(
      service,
      "/en/login/",
      first.cookie,
      first.member,
    );
    expect(
      (await callback(service, foreign, "learner-b", first.cookie)).headers.get(
        "location",
      ),
    ).toContain("failed");
    authentication();
    const stale = await start(
      service,
      "/en/login/",
      first.cookie,
      first.member,
    );
    expect(
      (await callback(service, stale, "learner-a", first.cookie)).headers.get(
        "location",
      ),
    ).toContain("failed");
    authentication(now());
    const fresh = await start(
      service,
      "/en/login/",
      first.cookie,
      first.member,
    );
    const verified = await callback(service, fresh, "learner-a", first.cookie);
    const changed = cookies(verified, sessionCookie)!.split(";")[0]!;
    const member = (await status(service, changed)) as Member;
    expect(member.fresh).toBe(true);
    expect(await status(service, first.cookie)).toEqual({ account: null });
    expect(
      (
        await post(
          service,
          "revoke",
          { confirm: "revoke", account: member.account },
          changed,
          member,
        )
      ).status,
    ).toBe(200);
    expect(await status(service, second.cookie)).toEqual({ account: null });
  });

  it("validates a backup, preserves the local original, deduplicates retry and enforces ownership", async () => {
    const { service, now } = fixture();
    const local = await Progress.open(memoryStore());
    const note = {
      ...stamp({}, now(), "UTC"),
      kind: "note" as const,
      id: crypto.randomUUID(),
      title: "Synthetic study note",
      body: "Review only",
      tags: [],
      created: now(),
    };
    await local.personal(note, 0);
    const body = await exportBackup(local, undefined, transferLimit);
    const first = await signIn(service, "learner-a");
    const other = await signIn(service, "learner-b");
    const send = (data: string, target: string, size?: number) =>
      api(service, "transfer", {
        method: "POST",
        body: data,
        headers: {
          Origin: origin,
          Cookie: first.cookie,
          "Content-Type": "application/x-ndjson",
          "X-Account-CSRF": first.member.csrf,
          "X-Account-Target": target,
          ...(size ? { "Content-Length": String(size) } : {}),
        },
      });
    expect((await send(body, other.member.account)).status).toBe(409);
    expect(
      (await send(body, first.member.account, transferLimit + 1)).status,
    ).toBe(413);
    expect((await send(body + "invalid", first.member.account)).status).toBe(
      400,
    );
    const saved = await send(body, first.member.account);
    expect(saved.status).toBe(201);
    const receipt = (await saved.json()) as { id: string; records: number };
    expect(receipt.records).toBeGreaterThan(0);
    const retry = await send(body, first.member.account);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(receipt);
    const query = "transfer?id=" + receipt.id;
    expect(
      (await api(service, query, { headers: { Cookie: other.cookie } })).status,
    ).toBe(404);
    expect(
      await (
        await api(service, query, { headers: { Cookie: first.cookie } })
      ).text(),
    ).toBe(body);
    expect(
      (await local.query({ kind: "note", limit: 2 })).records,
    ).toHaveLength(1);
    const verified = await callback(
      service,
      await start(service, "/en/login/", first.cookie, first.member),
      "learner-a",
      first.cookie,
    );
    const rotated = cookies(verified, sessionCookie)!.split(";")[0]!;
    const after = (await status(service, rotated)) as Member;
    expect(
      (
        await post(
          service,
          "delete",
          { confirm: "delete", account: after.account },
          rotated,
          after,
        )
      ).status,
    ).toBe(200);
    const reopened = await signIn(service, "learner-a");
    expect(reopened.member.account).not.toBe(after.account);
    expect(reopened.member.transfers).toEqual([]);
    expect(
      (await local.query({ kind: "note", limit: 2 })).records,
    ).toHaveLength(1);
  });
});
