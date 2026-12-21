ALTER TABLE pe_recovery ADD COLUMN expires INTEGER;
ALTER TABLE pe_recovery ADD COLUMN operator_case TEXT;

CREATE TABLE pe_restore_epoch (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  epoch INTEGER NOT NULL CHECK(epoch>=0)
) STRICT;
INSERT INTO pe_restore_epoch VALUES(1,0);

CREATE TABLE pe_privacy_executions (
  reference TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('recover','delete')),
  marker TEXT NOT NULL,
  completed INTEGER NOT NULL
) STRICT;
