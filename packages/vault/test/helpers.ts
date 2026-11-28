import { Database } from "bun:sqlite";
import type { Sql, SqlValue } from "../src/sql";
import { parseKeyring, newKekSpec } from "../src/keyring";
import { Vault } from "../src/vault";

export function memorySql(): Sql & { db: Database } {
  const db = new Database(":memory:");
  return {
    db,
    all: (q: string, ...p: SqlValue[]) => db.query(q).all(...(p as never[])) as Record<string, SqlValue>[],
    tx: <T>(fn: () => T) => db.transaction(fn)(),
  };
}

export const RING1 = newKekSpec(1);
export const RING2 = `${RING1},${newKekSpec(2)}`;

export async function newVault(id = "v-test", ring = RING1, sql = memorySql()) {
  let t = Date.parse("2026-11-27T08:00:00Z");
  const clock = () => new Date((t += 1000)).toISOString();
  const vault = new Vault(sql, await parseKeyring(ring), clock);
  await vault.create(id, "chris");
  return { vault, sql };
}

let n = 0;
export function charge(over: Partial<{ id: string; amount: number; amount_refunded: number; currency: string; status: "succeeded" | "failed" | "pending"; created: number; customer: string | null; metadata: Record<string, string> }> = {}) {
  n++;
  return {
    id: over.id ?? `ch_${n}`, object: "charge" as const, amount: over.amount ?? 10_000, amount_refunded: over.amount_refunded ?? 0,
    currency: over.currency ?? "usd", status: over.status ?? "succeeded", created: over.created ?? Math.floor(Date.parse("2026-11-10T10:00:00Z") / 1000),
    customer: over.customer ?? "cus_1", description: "Pilot subscription", metadata: over.metadata ?? {}, paid: true, refunded: false, livemode: false,
  };
}
