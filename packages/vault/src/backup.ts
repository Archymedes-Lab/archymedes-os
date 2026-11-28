import type { Row, Sql } from "./sql";
import { migrate } from "./sql";
import { genesisHash, headerOf, linkHash } from "./vault";

/**
 * Portable backups (architecture §13, ops). A backup is the vault's event log and its wrapped data keys exactly as
 * stored: every payload stays sealed, so a backup is as safe as the vault itself and is useless without the KEK.
 * It can be verified with no keys at all (the hash chain), and restoring it rebuilds every projection from the log.
 * Cloudflare also keeps 30 days of point-in-time recovery for SQLite Durable Objects; this is the copy you hold.
 */

export interface Backup {
  format: "archymedes-vault-backup";
  v: 1;
  vaultId: string;
  exportedAt: string;
  head: string | null;
  keys: { version: number; kek_id: number; wrapped: string; created_at: string }[];
  events: Row[];
}

export function exportVault(sql: Sql, now = new Date().toISOString()): Backup {
  const vaultId = sql.all("SELECT v FROM meta WHERE k = 'vault_id'")[0]?.v as string | undefined;
  if (!vaultId) throw new Error("No vault to export.");
  const events = sql.all("SELECT seq, id, at, type, source, account, external_id, content_hash, dek_version, nonce, ct, prev_hash, hash FROM events ORDER BY seq");
  const keys = sql.all("SELECT version, kek_id, wrapped, created_at FROM keys ORDER BY version") as Backup["keys"];
  return { format: "archymedes-vault-backup", v: 1, vaultId, exportedAt: now, head: (events.at(-1)?.hash as string | undefined) ?? null, keys, events };
}

/** Checks a backup without keys: the chain links from the vault's genesis to the recorded head. */
export async function verifyBackup(b: Backup): Promise<{ ok: boolean; length: number; reason?: string }> {
  if (b.format !== "archymedes-vault-backup" || b.v !== 1) return { ok: false, length: 0, reason: "not a vault backup" };
  let prev = await genesisHash(b.vaultId);
  for (const [i, r] of b.events.entries()) {
    const h = headerOf(r);
    if (h.seq !== i + 1) return { ok: false, length: i, reason: `gap at ${i + 1}` };
    if (r.prev_hash !== prev) return { ok: false, length: i, reason: `broken link at ${h.seq}` };
    const want = await linkHash(prev, h, r.nonce as string, r.ct as string);
    if (want !== r.hash) return { ok: false, length: i, reason: `tampered event ${h.seq}` };
    prev = want;
  }
  if (b.events.length && prev !== b.head) return { ok: false, length: b.events.length, reason: "head does not match" };
  if (!b.keys.length) return { ok: false, length: b.events.length, reason: "no data keys" };
  return { ok: true, length: b.events.length };
}

/** Restores into an empty store. Call `vault.rebuild()` afterwards to recreate the projections. */
export async function restoreVault(sql: Sql, b: Backup): Promise<void> {
  const v = await verifyBackup(b);
  if (!v.ok) throw new Error(`Backup does not verify: ${v.reason}`);
  migrate(sql);
  if (sql.all("SELECT v FROM meta WHERE k = 'vault_id'")[0]) throw new Error("Restore needs an empty vault.");
  sql.tx(() => {
    sql.all("INSERT INTO meta (k, v) VALUES ('vault_id', ?)", b.vaultId);
    for (const k of b.keys) sql.all("INSERT INTO keys (version, kek_id, wrapped, created_at) VALUES (?, ?, ?, ?)", k.version, k.kek_id, k.wrapped, k.created_at);
    for (const e of b.events)
      sql.all(
        "INSERT INTO events (seq, id, at, type, source, account, external_id, content_hash, dek_version, nonce, ct, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        e.seq, e.id, e.at, e.type, e.source, e.account, e.external_id, e.content_hash, e.dek_version, e.nonce, e.ct, e.prev_hash, e.hash,
      );
  });
}
