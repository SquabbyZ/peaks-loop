CREATE TABLE IF NOT EXISTS probe_items (
  id INTEGER PRIMARY KEY,
  label VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('new', 'done')),
  amount_cents INTEGER NOT NULL,
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  payload TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  schema_version INTEGER NOT NULL DEFAULT 1,
  published_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_probe_items_label ON probe_items (label);
CREATE INDEX IF NOT EXISTS idx_probe_items_created_at ON probe_items (created_at);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY,
  amount_cents INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

DELETE FROM ledger_entries;
