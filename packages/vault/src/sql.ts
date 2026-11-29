/**
 * The one storage port the core needs: synchronous SQLite, as Durable Objects (`ctx.storage.sql`) and Bun/Node
 * (`bun:sqlite`, `node:sqlite`) all provide. Adapters live with each runtime; the core never imports one.
 */

export type SqlValue = string | number | null | Uint8Array | ArrayBuffer;
export type Row = Record<string, SqlValue>;

export interface Sql {
  /** Runs one statement and returns its rows (empty for writes). */
  all(query: string, ...params: SqlValue[]): Row[];
  /** Runs `fn` atomically: every write inside commits together or not at all. */
  tx<T>(fn: () => T): T;
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
     seq INTEGER PRIMARY KEY,
     id TEXT NOT NULL UNIQUE,
     at TEXT NOT NULL,
     type TEXT NOT NULL,
     source TEXT NOT NULL,
     account TEXT NOT NULL,
     external_id TEXT NOT NULL,
     content_hash TEXT NOT NULL,
     dek_version INTEGER NOT NULL,
     nonce TEXT NOT NULL,
     ct TEXT NOT NULL,
     prev_hash TEXT NOT NULL,
     hash TEXT NOT NULL,
     UNIQUE (source, account, external_id, content_hash)
   )`,
  `CREATE TABLE IF NOT EXISTS keys (
     version INTEGER PRIMARY KEY,
     kek_id INTEGER NOT NULL,
     wrapped TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  // Projection: disposable, rebuilt from the log. Bodies stay sealed; only routing columns are plain.
  `CREATE TABLE IF NOT EXISTS records (
     record_id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     source TEXT NOT NULL,
     account TEXT NOT NULL,
     occurred_at TEXT NOT NULL,
     author_class TEXT NOT NULL,
     trust TEXT NOT NULL,
     deleted INTEGER NOT NULL DEFAULT 0,
     event_seq INTEGER NOT NULL,
     body_nonce TEXT NOT NULL,
     body_ct TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS records_kind_time ON records (kind, occurred_at)`,
  // Keyword search over the default tier only (architecture §5: the plaintext index lives inside this object).
  `CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(record_id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2')`,
  // The entity graph: blinded keys → entity, entity ↔ record links. Display names are sealed.
  `CREATE TABLE IF NOT EXISTS entities (entity_id TEXT PRIMARY KEY, kind TEXT NOT NULL, display_nonce TEXT NOT NULL, display_ct TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS entity_keys (key_blind TEXT PRIMARY KEY, entity_id TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS entity_keys_entity ON entity_keys (entity_id)`,
  `CREATE TABLE IF NOT EXISTS links (entity_id TEXT NOT NULL, record_id TEXT NOT NULL, rel TEXT NOT NULL, PRIMARY KEY (entity_id, record_id, rel))`,
  `CREATE INDEX IF NOT EXISTS links_record ON links (record_id)`,
  `CREATE TABLE IF NOT EXISTS grants (grant_id TEXT PRIMARY KEY, client_id TEXT NOT NULL, body TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS grants_client ON grants (client_id)`,
  `CREATE TABLE IF NOT EXISTS proposals (proposal_id TEXT PRIMARY KEY, client_id TEXT NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL, body_nonce TEXT NOT NULL, body_ct TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shares (share_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, body TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS members (vault_id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ledger (
     forecast_id TEXT PRIMARY KEY,
     due TEXT NOT NULL,
     status TEXT NOT NULL,
     compass_task TEXT,
     event_seq INTEGER NOT NULL,
     body_nonce TEXT NOT NULL,
     body_ct TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS ledger_due ON ledger (status, due)`,
  // Operational state, outside the log: connector cursors and sealed credentials.
  `CREATE TABLE IF NOT EXISTS cursors (
     connector TEXT NOT NULL,
     account TEXT NOT NULL,
     cursor TEXT,
     last_ok_at TEXT,
     error TEXT,
     PRIMARY KEY (connector, account)
   )`,
  `CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, nonce TEXT NOT NULL, ct TEXT NOT NULL)`,
  // Reminders already sent (hashed keys), so none goes out twice; pruned after a month.
  `CREATE TABLE IF NOT EXISTS notify_sent (key TEXT PRIMARY KEY, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (
     seq INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     subject TEXT NOT NULL,
     action TEXT NOT NULL,
     detail TEXT NOT NULL
   )`,
];

export const PROJECTION_TABLES = ["records", "ledger", "fts", "entities", "entity_keys", "links", "grants", "proposals", "shares", "members"] as const;
export const ALL_TABLES = ["events", "keys", "meta", "records", "ledger", "cursors", "secrets", "audit", "fts", "entities", "entity_keys", "links", "grants", "proposals", "shares", "members", "notify_sent"] as const;

export function migrate(sql: Sql): void {
  for (const s of SCHEMA) sql.all(s);
}
