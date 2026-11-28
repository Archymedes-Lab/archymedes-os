import { describe, expect, it } from "vitest";
import { backupFromStorage, browserBackend, idbRowStore, memoryRowStore, parseBackup, STATE_KEY } from "../src/lib/backend";
import { sha256Hex } from "../src/lib/files";
import type { RowStore } from "../src/lib/backend";

const now = () => "2026-11-25T08:00:00.000Z";
const input = { companyName: "Rows Co", businessModel: "subscription" as const, currency: "USD", timezone: "UTC", fiscalYearStartMonth: 1, admin: { name: "Alex", title: "" }, sampleData: true };
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}
function counting(inner: RowStore = memoryRowStore()) {
  const c = { saves: 0 };
  return { c, store: { load: inner.load, save: async (r: Parameters<RowStore["save"]>[0]) => { c.saves++; await inner.save(r); } } as RowStore };
}
const csv = "invoice_id,paid_at,amount\nN-1,2026-11-20,10.00\nN-2,2026-11-21,20.00\n";
const mapping = { externalId: "invoice_id", occurredAt: "paid_at", amount: "amount", defaultCurrency: "USD", extra: {} };

describe("browser storage keeps data rows apart", () => {
  it("rolls back imported rows when the workspace metadata cannot be saved", async () => {
    const kv = memory();
    let full = false;
    const storage = { ...kv, setItem: (key: string, value: string) => { if (full) throw new Error("Storage quota exceeded"); kv.setItem(key, value); } };
    const rows = memoryRowStore();
    const b = browserBackend(storage, now, rows);
    await b.createWorkspace(input);
    const ws = (await b.session()).identities[0].workspaceId;
    const before = await rows.load();
    full = true;
    await b.request({ method: "POST", path: `/v1/workspaces/${ws}/imports`, body: { csv, mapping, dryRun: false }, idempotencyKey: "quota-test" });
    expect(await rows.load()).toEqual(before);
    const reloaded = browserBackend(storage, now, rows);
    expect((await reloaded.session()).actorId).toBe((await b.session()).actorId);
    const saved = await reloaded.request({ method: "GET", path: `/v1/workspaces/${ws}/source-rows` });
    expect((saved.body as { total: number }).total).toBe(before!.length);
  });

  it("refuses an unsupported backup before writing anything", async () => {
    const kv = memory();
    const b = browserBackend(kv, now, memoryRowStore());
    await b.createWorkspace(input);
    const before = kv.getItem(STATE_KEY);
    const backup = JSON.parse((await b.backup!())!);
    backup.data.state.schemaVersion = 2;
    await expect(b.restore!(JSON.stringify(backup))).rejects.toThrow("unsupported workspace format");
    expect(kv.getItem(STATE_KEY)).toBe(before);
  });
  it("keeps the saved core untouched when imported rows cannot be recovered", async () => {
    const kv = memory();
    await browserBackend(kv, now, memoryRowStore()).createWorkspace(input);
    const before = kv.getItem(STATE_KEY);
    const reloaded = browserBackend(kv, now, memoryRowStore());
    await expect(reloaded.session()).rejects.toThrow("rows are missing or incomplete");
    await expect(reloaded.createWorkspace(input)).rejects.toThrow("rows are missing or incomplete");
    expect(kv.getItem(STATE_KEY)).toBe(before);
    const recovery = JSON.parse((await backupFromStorage(kv, memoryRowStore()))!);
    expect(recovery.format).toBe("archymedes-os-recovery");
    expect(recovery.core).toBe(before);
  });

  it("rejects tampered attachment bytes before replacing the saved workspace", async () => {
    const kv = memory();
    const b = browserBackend(kv, now, memoryRowStore());
    await b.createWorkspace(input);
    const before = kv.getItem(STATE_KEY);
    const backup = JSON.parse((await b.backup!())!);
    const tenantId = backup.data.state.tenants[0].id;
    backup.data.state.documents = [{ id: "doc-a", tenantId, name: "proof.txt", mime: "text/plain", size: 5, sha256: await sha256Hex("proof"), preview: "proof", storage: "browser", attachedTo: null, uploadedBy: backup.data.actorId, uploadedAt: now() }];
    backup.files = [{ id: "doc-a", base64: btoa("wrong") }];
    await expect(b.restore!(JSON.stringify(backup))).rejects.toThrow("does not match its recorded digest");
    expect(kv.getItem(STATE_KEY)).toBe(before);
  });
  it("writes rows only when an import adds some, and keeps localStorage small", async () => {
    const kv = memory();
    const { c, store } = counting();
    const b = browserBackend(kv, now, store);
    await b.createWorkspace(input);
    expect(c.saves).toBe(1);
    const ws = (await b.session()).identities[0].workspaceId;
    const raw = JSON.parse(kv.m.get(STATE_KEY)!);
    expect(raw.state.rows).toEqual([]);
    expect(raw.rowsExternal.count).toBeGreaterThan(100);

    await b.request({ method: "POST", path: `/v1/workspaces/${ws}/tasks`, body: { title: "x", doneWhen: ["y"] }, idempotencyKey: "a" });
    expect(c.saves).toBe(1); // an ordinary change does not rewrite rows
    await b.request({ method: "POST", path: `/v1/workspaces/${ws}/imports`, body: { csv, mapping, dryRun: false }, idempotencyKey: "b" });
    expect(c.saves).toBe(2);
    expect(JSON.parse(kv.m.get(STATE_KEY)!).rowsExternal.count).toBe(raw.rowsExternal.count + 2);

    // A reload brings the rows back from the row store.
    const again = browserBackend(kv, now, store);
    const r = await again.request({ method: "GET", path: `/v1/workspaces/${ws}/source-rows` });
    expect((r.body as { total: number }).total).toBe(raw.rowsExternal.count + 2);
  });

  it("an older save with rows inline still loads, and is split on the next save", async () => {
    const kv = memory();
    const old = browserBackend(kv, now, memoryRowStore());
    await old.createWorkspace(input);
    const backup = parseBackup((await old.backup!())!);
    kv.setItem(STATE_KEY, JSON.stringify(backup)); // the pre-split format: everything in one string
    const { c, store } = counting();
    const b = browserBackend(kv, now, store);
    const ws = (await b.session()).identities[0].workspaceId;
    expect(((await b.request({ method: "GET", path: `/v1/workspaces/${ws}/source-rows` })).body as { total: number }).total).toBe(backup.state.rows.length);
    await b.request({ method: "POST", path: `/v1/workspaces/${ws}/tasks`, body: { title: "x", doneWhen: ["y"] }, idempotencyKey: "a" });
    expect(c.saves).toBe(1);
    expect(JSON.parse(kv.m.get(STATE_KEY)!).state.rows).toEqual([]);
  });

  it("IndexedDB holds the rows across instances", async () => {
    const a = idbRowStore("rows-test");
    const rows = [{ id: "r1" }, { id: "r2" }] as unknown as Parameters<RowStore["save"]>[0];
    await a.save(rows);
    expect(await idbRowStore("rows-test").load()).toEqual(rows);
  });
});
