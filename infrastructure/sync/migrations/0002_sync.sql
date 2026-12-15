CREATE TABLE pe_records (
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  cursor INTEGER NOT NULL,
  hash TEXT NOT NULL,
  body TEXT,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (account, id)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX pe_records_delta ON pe_records(account, cursor);

CREATE TABLE pe_operations (
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  record_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied','same','conflict','capacity')),
  created INTEGER NOT NULL,
  batch TEXT NOT NULL,
  PRIMARY KEY (account, event)
) STRICT, WITHOUT ROWID;
CREATE INDEX pe_operations_expiry ON pe_operations(created);
CREATE INDEX pe_accounts_deleted ON pe_accounts(deleted_at) WHERE deleted_at IS NOT NULL;
