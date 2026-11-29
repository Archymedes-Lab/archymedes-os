import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseKeyring } from "../src/keyring";
import { Vault } from "../src/vault";
import { chargeRecord } from "../src/connectors/stripe";
import { charge, memorySql, newVault, RING1, RING2 } from "./helpers";

describe("vault log", () => {
  test("create, append, read back sealed events", async () => {
    const { vault, sql } = await newVault();
    const r = await vault.append({ type: "record_upserted", record: chargeRecord(charge({ id: "ch_a" }), "acct") }, { source: "stripe", account: "acct", externalId: "ch_a" });
    expect(r.seq).toBe(2);
    const evs = await vault.events();
    expect(evs.map((e) => e.change.type)).toEqual(["vault_created", "record_upserted"]);
    // Payload is sealed at rest: the amount and description never appear in the stored row.
    const raw = JSON.stringify(sql.all("SELECT * FROM events"));
    expect(raw).not.toContain("Pilot subscription");
    expect(raw).not.toContain("ch_a\",\"amount");
  });

  test("invariant 4: replaying the same record is a no-op; a changed record is a new event", async () => {
    const { vault } = await newVault();
    const rec = chargeRecord(charge({ id: "ch_r" }), "acct");
    const meta = { source: "stripe", account: "acct", externalId: "ch_r" };
    const a = await vault.append({ type: "record_upserted", record: rec }, meta);
    const b = await vault.append({ type: "record_upserted", record: rec }, meta);
    expect(b).toEqual({ ...a, duplicate: true });
    const refunded = { ...rec, data: { ...rec.data, amountRefunded: 5_000 } };
    const c = await vault.append({ type: "record_upserted", record: refunded }, meta);
    expect(c.duplicate).toBe(false);
    const [only] = await vault.records({ kind: "payment" });
    expect(only.data.amountRefunded).toBe(5_000);
  });

  test("invariant 4 (property): any replay order of a set of records gives the same projection", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 25 }), async (picks) => {
        const { vault } = await newVault();
        const recs = [0, 1, 2, 3, 4, 5].map((i) => chargeRecord(charge({ id: `ch_p${i}`, amount: 100 * (i + 1) }), "acct"));
        for (const i of picks) await vault.append({ type: "record_upserted", record: recs[i] }, { source: "stripe", account: "acct", externalId: recs[i].externalId });
        const distinct = new Set(picks).size;
        expect((await vault.records()).length).toBe(distinct);
        expect((await vault.verify()).length).toBe(1 + distinct);
      }),
      { numRuns: 30 },
    );
    // 30 random vaults with up to 25 sealed appends each: give it room under a loaded run.
  }, 30_000);

  test("invariant 3: the chain verifies without keys and catches any tampering", async () => {
    const { vault, sql } = await newVault();
    for (let i = 0; i < 5; i++) await vault.append({ type: "record_upserted", record: chargeRecord(charge(), "acct") }, { source: "stripe", account: "acct", externalId: `x${i}` });
    expect((await vault.verify()).ok).toBe(true);
    const keyless = new Vault(sql, await parseKeyring("9:" + btoa(String.fromCharCode(...new Uint8Array(32)))));
    expect((await keyless.verify()).ok).toBe(true);
    sql.all("UPDATE events SET ct = ? WHERE seq = 3", "AAAA");
    const v = await vault.verify();
    expect(v.ok).toBe(false);
    expect(v.brokenAt).toBe(3);
  });

  test("invariant 5: a payload cannot be moved under another header", async () => {
    const { vault, sql } = await newVault();
    await vault.append({ type: "connector_set", connector: "stripe", account: "a" });
    await vault.append({ type: "connector_set", connector: "stripe", account: "b" });
    const [x] = sql.all("SELECT nonce, ct FROM events WHERE seq = 2");
    sql.all("UPDATE events SET nonce = ?, ct = ? WHERE seq = 3", x.nonce, x.ct);
    await expect(vault.events(3)).rejects.toThrow();
  });

  test("invariant 2: rebuilding the projection from the log gives the same records and ledger", async () => {
    const { vault } = await newVault();
    for (let i = 0; i < 4; i++) {
      const rec = chargeRecord(charge({ id: `ch_b${i}`, amount: 1000 * i }), "acct");
      await vault.append({ type: "record_upserted", record: rec }, { source: "stripe", account: "acct", externalId: rec.externalId });
    }
    await vault.append({ type: "record_deleted", recordId: "stripe:acct:ch_b1", reason: "test" });
    await vault.append({ type: "forecast_bound", forecastId: "fc-1", decisionId: null, goal: "Pilot revenue", binding: { metric: "stripe_net_revenue", currency: "usd", from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" }, forecast: { expected: 5000, low: 3000, high: 8000 }, due: "2026-12-01T00:00:00Z" });
    const before = { records: await vault.records({ includeDeleted: true }), ledger: await vault.ledger() };
    await vault.rebuild();
    expect({ records: await vault.records({ includeDeleted: true }), ledger: await vault.ledger() }).toEqual(before);
    expect((await vault.records()).length).toBe(3);
  });

  test("keys: rotate the data key and the KEK; everything stays readable", async () => {
    const sql = memorySql();
    const { vault } = await newVault("v-rot", RING1, sql);
    await vault.append({ type: "connector_set", connector: "stripe", account: "a" });
    await vault.setSecret("stripe:key", "rk_test_123");
    expect(await vault.rotateDek()).toBe(2);
    await vault.append({ type: "connector_set", connector: "stripe", account: "b" });
    const ring2 = new Vault(sql, await parseKeyring(RING2));
    expect(await ring2.rewrap()).toBe(2);
    expect(sql.all("SELECT DISTINCT kek_id FROM keys").map((r) => r.kek_id)).toEqual([2]);
    expect((await ring2.events()).length).toBe(3);
    expect(await ring2.secret("stripe:key")).toBe("rk_test_123");
  });

  test("invariant 10: erase crypto-shreds and removes every row", async () => {
    const { vault, sql } = await newVault();
    await vault.setSecret("stripe:key", "rk_test_123");
    await vault.append({ type: "connector_set", connector: "stripe", account: "a" });
    vault.erase();
    for (const t of ["events", "keys", "secrets", "records", "ledger", "meta"]) expect(sql.all(`SELECT COUNT(*) AS n FROM ${t}`)[0].n).toBe(0);
    expect(vault.id).toBeNull();
  });

  test("validation refuses control characters and bad forecasts", async () => {
    const { vault } = await newVault();
    await expect(vault.append({ type: "connector_set", connector: "stri\u0007pe", account: "a" })).rejects.toThrow("Invalid change");
    await expect(
      vault.append({ type: "forecast_bound", forecastId: "f", decisionId: null, goal: "g", binding: { metric: "stripe_net_revenue", currency: "usd", from: "2026-11-01", to: "2026-12-01" }, forecast: { expected: 10, low: 20, high: 30 }, due: "2026-12-01" }),
    ).rejects.toThrow("low <= expected <= high");
  });

  test("appends are serialized: concurrent writers cannot fork the chain", async () => {
    const { vault } = await newVault();
    await Promise.all(Array.from({ length: 20 }, (_, i) => vault.append({ type: "connector_set", connector: "c", account: `a${i}` })));
    const v = await vault.verify();
    expect(v).toMatchObject({ ok: true, length: 21 });
  });

  test("audit records actions", async () => {
    const { vault } = await newVault();
    vault.audit("claude", "read", { n: 1 });
    expect(vault.auditLog()[0]).toMatchObject({ subject: "claude", action: "read", detail: { n: 1 } });
  });
});
