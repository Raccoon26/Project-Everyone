import type { Receipt } from "./contracts.ts";

export type Flow = {
  started: number;
  nonce: string;
  verifier: string;
  returnTo: string;
  sessionKey?: string;
  setupKey?: string;
};

export type Session = {
  account: string;
  csrf: string;
  expires: number;
  idleUntil: number;
  freshUntil: number;
};

export interface AccountStore {
  consumeFlow(key: string, oldest: number): Promise<Flow | undefined>;
  addFlow(key: string, flow: Flow, oldest: number): Promise<boolean>;
  identity(key: string, create: boolean): Promise<string | undefined>;
  signIn(
    identity: string,
    key: string,
    session: Omit<Session, "account">,
    now: number,
    setup?: { secret: string; expires: number },
  ): Promise<boolean>;
  active(key: string | undefined, now: number): Promise<Session | undefined>;
  startSession(
    key: string,
    session: Session,
    previous: string | undefined,
    now: number,
  ): Promise<boolean>;
  touch(key: string, until: number): Promise<void>;
  end(key: string): Promise<void>;
  closeAccount(
    account: string,
    key: string,
    remove: boolean,
    now: number,
    proof?: string,
  ): Promise<boolean>;
  receipts(account: string): Promise<Receipt[]>;
  transfer(
    account: string,
    receipt: string,
    access?: { session: string; now: () => number },
  ): Promise<ReadableStream<Uint8Array> | string | undefined>;
  saveTransfer(
    account: string,
    key: string,
    body: string,
    receipt: Receipt,
    now: number,
  ): Promise<{ receipt: Receipt; created: boolean } | undefined>;
}

export function memoryAccounts(): AccountStore {
  const flows = new Map<string, Flow>();
  const identities = new Map<string, string>();
  const sessions = new Map<string, Session>();
  const accounts = new Map<
    string,
    {
      identity: string;
      transfers: Map<string, { receipt: Receipt; body: string }>;
    }
  >();
  const active = (key: string | undefined, now: number) => {
    const session = key ? sessions.get(key) : undefined;
    return session && session.expires > now && session.idleUntil > now
      ? session
      : undefined;
  };
  return {
    async consumeFlow(key, oldest) {
      const flow = flows.get(key);
      flows.delete(key);
      return flow && flow.started > oldest ? flow : undefined;
    },
    async addFlow(key, flow, oldest) {
      for (const [key, flow] of flows)
        if (flow.started <= oldest) flows.delete(key);
      if (flows.size >= 128) return false;
      flows.set(key, flow);
      return true;
    },
    async identity(identity, create) {
      const known = identities.get(identity);
      if (known || !create || accounts.size >= 128) return known;
      const account = crypto.randomUUID();
      accounts.set(account, { identity, transfers: new Map() });
      identities.set(identity, account);
      return account;
    },
    async active(key, now) {
      return active(key, now);
    },
    async signIn(identity, key, session, now) {
      for (const existing of sessions.keys())
        if (!active(existing, now)) sessions.delete(existing);
      const known = identities.get(identity);
      if (
        sessions.size >= 512 ||
        sessions.has(key) ||
        (!known && accounts.size >= 128)
      )
        return false;
      const account = known ?? crypto.randomUUID();
      if (!known) {
        accounts.set(account, { identity, transfers: new Map() });
        identities.set(identity, account);
      }
      sessions.set(key, { ...session, account });
      return true;
    },
    async startSession(key, session, previous, now) {
      for (const key of sessions.keys())
        if (!active(key, now)) sessions.delete(key);
      if (
        !accounts.has(session.account) ||
        (previous && active(previous, now)?.account !== session.account) ||
        (sessions.size >= 512 && !previous)
      )
        return false;
      if (previous) sessions.delete(previous);
      sessions.set(key, session);
      return true;
    },
    async touch(key, until) {
      const session = sessions.get(key);
      if (session) session.idleUntil = Math.min(session.expires, until);
    },
    async end(key) {
      sessions.delete(key);
    },
    async closeAccount(account, key, remove, now, proof) {
      if (proof) return false;
      const current = active(key, now);
      if (current?.account !== account || current.freshUntil <= now)
        return false;
      const row = accounts.get(account);
      if (!row) return false;
      for (const [key, value] of sessions)
        if (value.account === account) sessions.delete(key);
      if (remove) {
        accounts.delete(account);
        identities.delete(row.identity);
      }
      return true;
    },
    async receipts(account) {
      return [...(accounts.get(account)?.transfers.values() ?? [])].map(
        ({ receipt }) => receipt,
      );
    },
    async transfer(account, receipt, access) {
      if (access && active(access.session, access.now())?.account !== account)
        return;
      return accounts.get(account)?.transfers.get(receipt)?.body;
    },
    async saveTransfer(account, key, body, receipt, now) {
      const target = accounts.get(account);
      if (!target || active(key, now)?.account !== account) return;
      const previous = [...target.transfers.values()].find(
        (item) => item.receipt.sha256 === receipt.sha256,
      );
      if (previous) return { receipt: previous.receipt, created: false };
      let bytes = 0;
      for (const row of accounts.values())
        for (const part of row.transfers.values()) bytes += part.receipt.bytes;
      if (
        target.transfers.size >= 16 ||
        bytes + receipt.bytes > 64 * 1024 * 1024
      )
        return;
      target.transfers.set(receipt.id, { receipt, body });
      return { receipt, created: true };
    },
  };
}
