CREATE TABLE pe_accounts (
  id TEXT PRIMARY KEY,
  identity TEXT UNIQUE,
  deleted_at INTEGER,
  cursor INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  rate_window INTEGER NOT NULL DEFAULT 0,
  rate_count INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE pe_sessions (
  key TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires INTEGER NOT NULL,
  idle_until INTEGER NOT NULL,
  fresh_until INTEGER NOT NULL
) STRICT;
CREATE INDEX pe_sessions_owner ON pe_sessions(account);
CREATE INDEX pe_sessions_expiry ON pe_sessions(expires);

CREATE TABLE pe_flows (
  key TEXT PRIMARY KEY,
  started INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  session_key TEXT
) STRICT;
CREATE INDEX pe_flows_started ON pe_flows(started);

CREATE TABLE pe_transfers (
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  records INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (account, id),
  UNIQUE (account, sha256)
) STRICT, WITHOUT ROWID;

CREATE TABLE pe_transfer_parts (
  account TEXT NOT NULL,
  transfer TEXT NOT NULL,
  part INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (account, transfer, part),
  FOREIGN KEY (account, transfer) REFERENCES pe_transfers(account, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
