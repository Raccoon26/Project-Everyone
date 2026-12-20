CREATE TABLE pe_auth_diagnostics (
  id TEXT PRIMARY KEY,
  correlation TEXT NOT NULL,
  at INTEGER NOT NULL,
  stage TEXT NOT NULL,
  reason TEXT,
  status INTEGER
) STRICT;
CREATE INDEX pe_auth_diagnostics_at ON pe_auth_diagnostics(at, id);
