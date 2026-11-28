import type { Connector } from "./connectors/types";
import { ConnectorError } from "./connectors/types";
import type { Vault } from "./vault";

export interface SyncReport {
  connector: string;
  account: string;
  appended: number;
  duplicates: number;
  more: boolean;
  error: string | null;
}

/**
 * One bounded sync step: read the cursor, pull a delta, append every record (replays are no-ops), then move the
 * cursor. The cursor moves only after the records are in the log, so a crash re-reads rather than skips.
 */
export async function syncOnce(vault: Vault, c: Connector): Promise<SyncReport> {
  const { cursor } = vault.cursor(c.id, c.account);
  try {
    const d = await c.delta(cursor);
    let appended = 0;
    let duplicates = 0;
    for (const record of d.records) {
      const r = await vault.append({ type: "record_upserted", record }, { source: c.id, account: c.account, externalId: record.externalId });
      if (r.duplicate) duplicates++;
      else appended++;
    }
    for (const recordId of d.deleted ?? []) {
      await vault.append({ type: "record_deleted", recordId, reason: `deleted at ${c.id}` }, { source: c.id, account: c.account, externalId: `deleted:${recordId}` });
      appended++;
    }
    vault.setCursor(c.id, c.account, { cursor: d.next, ok: true, error: null });
    return { connector: c.id, account: c.account, appended, duplicates, more: d.more, error: null };
  } catch (e) {
    const message = e instanceof ConnectorError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
    vault.setCursor(c.id, c.account, { error: message.slice(0, 500) });
    if (e instanceof ConnectorError && !e.retryable) return { connector: c.id, account: c.account, appended: 0, duplicates: 0, more: false, error: message };
    throw e;
  }
}

/** Pages through a connector until it has nothing more or the page budget is spent (alarms continue later). */
export async function syncAll(vault: Vault, c: Connector, maxSteps = 10): Promise<SyncReport> {
  const total: SyncReport = { connector: c.id, account: c.account, appended: 0, duplicates: 0, more: false, error: null };
  for (let i = 0; i < maxSteps; i++) {
    const r = await syncOnce(vault, c);
    total.appended += r.appended;
    total.duplicates += r.duplicates;
    total.more = r.more;
    total.error = r.error;
    if (!r.more || r.error) break;
  }
  return total;
}
