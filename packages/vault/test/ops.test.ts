import { describe, expect, test } from "bun:test";
import { exportVault, restoreVault, verifyBackup } from "../src/backup";
import { checkVault } from "../src/monitor";
import { chargeRecord } from "../src/connectors/stripe";
import { parseKeyring } from "../src/keyring";
import { Vault } from "../src/vault";
import { charge, memorySql, newVault, RING1 } from "./helpers";

describe("backups", () => {
  test("export stays sealed, verifies without keys, and restores to the same records", async () => {
    const { vault, sql } = await newVault("v-bak", RING1);
    for (let i = 0; i < 4; i++) {
      const r = chargeRecord({ ...charge({ id: `ch_b${i}` }), description: "Secret pilot pricing" }, "main");
      await vault.append({ type: "record_upserted", record: r }, { source: "stripe", account: "main", externalId: r.externalId });
    }
    const b = exportVault(sql);
    expect(JSON.stringify(b)).not.toContain("Secret pilot pricing");
    expect(await verifyBackup(b)).toEqual({ ok: true, length: 5 });
    const fresh = memorySql();
    await restoreVault(fresh, b);
    const restored = new Vault(fresh, await parseKeyring(RING1));
    await restored.rebuild();
    expect(await restored.records()).toEqual(await vault.records());
    expect((await restored.verify()).ok).toBe(true);
    await expect(restoreVault(fresh, b)).rejects.toThrow("empty vault");
  });

  test("a tampered or truncated backup is refused", async () => {
    const { vault, sql } = await newVault("v-bak2", RING1);
    await vault.append({ type: "connector_set", connector: "stripe", account: "a" });
    const b = exportVault(sql);
    expect((await verifyBackup({ ...b, events: [{ ...b.events[1], ct: "AAAA" }, ...b.events.slice(2)] })).ok).toBe(false);
    expect((await verifyBackup({ ...b, events: b.events.slice(0, 1) })).reason).toBe("head does not match");
    await expect(restoreVault(memorySql(), { ...b, events: [b.events[1]] })).rejects.toThrow("does not verify");
  });
});

describe("monitor", () => {
  const now = Date.parse("2026-11-27T12:00:00Z");
  test("healthy vault: no alerts; broken chain is critical; failing or stale sources warn", () => {
    const ok = { vaultId: "v", chain: { ok: true }, connectors: [{ connector: "stripe", account: "main", lastOkAt: "2026-11-27T11:50:00Z", error: null }] };
    expect(checkVault(ok, now)).toEqual([]);
    const bad = checkVault({ vaultId: "v", chain: { ok: false, brokenAt: 7, reason: "hash does not match contents" }, connectors: [{ connector: "stripe", account: "main", lastOkAt: "2026-11-27T11:50:00Z", error: "unauthorized: key revoked" }, { connector: "ctx", account: "os", lastOkAt: "2026-11-27T06:00:00Z", error: null }] }, now);
    expect(bad.map((a) => [a.key, a.severity])).toEqual([["chain", "critical"], ["err:stripe:main", "warning"], ["stale:ctx:os", "warning"]]);
  });
});
