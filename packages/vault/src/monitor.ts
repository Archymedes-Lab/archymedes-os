/**
 * What the hourly monitor checks for each vault (ops). Pure: status in, alerts out. The Worker raises alerts as
 * Compass tasks (live), one per vault, problem and day, so a person sees them where the work is.
 */

export interface VaultStatus {
  vaultId: string | null;
  chain: { ok: boolean; brokenAt?: number; reason?: string };
  connectors: { connector: string; account: string; lastOkAt: string | null; error: string | null }[];
  ledger?: { open?: number };
}

export interface Alert {
  key: string;
  severity: "critical" | "warning";
  title: string;
  detail: string;
}

export const STALE_MS = 3 * 60 * 60_000;

export function checkVault(s: VaultStatus, now: number): Alert[] {
  const id = s.vaultId ?? "unknown";
  const out: Alert[] = [];
  if (!s.chain.ok)
    out.push({ key: "chain", severity: "critical", title: `Vault ${id}: history does not verify`, detail: `The hash chain breaks at event ${s.chain.brokenAt ?? "?"} (${s.chain.reason ?? "unknown"}). Stop writes, compare with the latest backup, and investigate before anything else.` });
  for (const c of s.connectors) {
    if (c.error) out.push({ key: `err:${c.connector}:${c.account}`, severity: "warning", title: `Vault ${id}: ${c.connector} sync failing`, detail: `${c.connector} (${c.account}) last error: ${c.error.slice(0, 300)}` });
    else if (!c.lastOkAt || now - Date.parse(c.lastOkAt) > STALE_MS)
      out.push({ key: `stale:${c.connector}:${c.account}`, severity: "warning", title: `Vault ${id}: ${c.connector} has not synced`, detail: `${c.connector} (${c.account}) last synced ${c.lastOkAt ?? "never"}; syncs run every 15 minutes.` });
  }
  return out;
}
