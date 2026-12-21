-- Apply only to the separate deletion and privacy journal database.
CREATE TABLE pe_deletion_journal (
  account TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
) STRICT;

CREATE TABLE pe_restore_gate (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  epoch INTEGER NOT NULL CHECK(epoch>=0),
  state TEXT NOT NULL CHECK(state IN ('ready','maintenance'))
) STRICT;
INSERT INTO pe_restore_gate VALUES(1,0,'ready');

CREATE TABLE pe_privacy_cases (
  reference TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('recover','delete')),
  requested INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected','executing','completed')),
  target TEXT,
  reviewer TEXT,
  executor TEXT,
  decision TEXT,
  evidence TEXT,
  event_actor TEXT NOT NULL DEFAULT 'requester',
  appeals INTEGER NOT NULL DEFAULT 0 CHECK(appeals BETWEEN 0 AND 1)
) STRICT;
CREATE INDEX pe_privacy_cases_requested ON pe_privacy_cases(requested);
CREATE INDEX pe_privacy_cases_state ON pe_privacy_cases(state,updated);
CREATE UNIQUE INDEX pe_privacy_active_target ON pe_privacy_cases(target,kind)
  WHERE target IS NOT NULL AND state IN ('approved','executing');

CREATE TABLE pe_privacy_events (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL REFERENCES pe_privacy_cases(reference) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  occurred INTEGER NOT NULL
) STRICT;

CREATE TRIGGER pe_privacy_case_created AFTER INSERT ON pe_privacy_cases
BEGIN
  INSERT INTO pe_privacy_events(reference,actor,action,reason,occurred)
  VALUES(NEW.reference,NEW.event_actor,'pending','received',NEW.requested);
END;
CREATE TRIGGER pe_privacy_case_changed AFTER UPDATE OF state ON pe_privacy_cases
WHEN OLD.state<>NEW.state
BEGIN
  INSERT INTO pe_privacy_events(reference,actor,action,reason,occurred)
  VALUES(NEW.reference,NEW.event_actor,NEW.state,coalesce(NEW.decision,'reconsideration'),NEW.updated);
END;
