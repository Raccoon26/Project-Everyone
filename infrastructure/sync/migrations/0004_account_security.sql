ALTER TABLE pe_flows ADD COLUMN setup_key TEXT;

CREATE TABLE pe_setup_grants (
  session TEXT PRIMARY KEY REFERENCES pe_sessions(key) ON DELETE CASCADE,
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  secret TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
) STRICT;

CREATE TABLE pe_passkeys (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK(counter>=0),
  created INTEGER NOT NULL,
  last_used INTEGER,
  registration TEXT NOT NULL UNIQUE
) STRICT;
CREATE INDEX pe_passkeys_owner ON pe_passkeys(account);

CREATE TABLE pe_recovery (
  account TEXT PRIMARY KEY REFERENCES pe_accounts(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created INTEGER NOT NULL
) STRICT;

CREATE TABLE pe_security_challenges (
  challenge TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  session TEXT NOT NULL REFERENCES pe_sessions(key) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('register','add','remove','delete','revoke')),
  authority TEXT CHECK(authority IN ('setup','proof','recovery')),
  authority_key TEXT,
  expires INTEGER NOT NULL,
  UNIQUE(session,purpose)
) STRICT;
CREATE INDEX pe_security_challenges_expiry ON pe_security_challenges(expires);

CREATE TABLE pe_security_proofs (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES pe_accounts(id) ON DELETE CASCADE,
  session TEXT NOT NULL REFERENCES pe_sessions(key) ON DELETE CASCADE,
  credential TEXT NOT NULL REFERENCES pe_passkeys(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('add','remove','delete','revoke')),
  method TEXT NOT NULL CHECK(method='passkey'),
  verified_at INTEGER NOT NULL,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  UNIQUE(session,purpose)
) STRICT;
CREATE INDEX pe_security_proofs_expiry ON pe_security_proofs(expires);
CREATE INDEX pe_security_proofs_session ON pe_security_proofs(session);

CREATE TABLE pe_privacy_requests (
  account TEXT PRIMARY KEY REFERENCES pe_accounts(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  requested INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status='awaiting_review')
) STRICT;
