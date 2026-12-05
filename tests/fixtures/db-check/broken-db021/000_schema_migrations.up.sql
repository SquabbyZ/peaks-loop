CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER NOT NULL,
  filename VARCHAR(255) NOT NULL,
  checksum VARCHAR(64) NOT NULL,
  applied_at INTEGER NOT NULL,
  PRIMARY KEY (version)
);
