import { describe, expect, it } from "vitest";
import { buildWorkspace } from "@archymedes/engine/templates";
import { vaultProvider } from "@archymedes/engine/vault";
import { loadState, memoryKv, saveState, sealedKv } from "../src/store";

const now = "2026-11-25T08:00:00.000Z";
let n = 0;
const w = buildWorkspace({ companyName: "Sealed Co", businessModel: "subscription", currency: "USD", timezone: "UTC", fiscalYearStartMonth: 1, admin: { name: "Ada Admin", title: "" }, sampleData: true }, now, (p) => `${p}-${++n}`);
const state = () => ({ schemaVersion: 1, seq: 0, tenants: [w.tenant], members: w.members, profiles: [w.profile], policies: [w.policy], metrics: w.metrics, objectives: w.objectives, decisions: w.decisions, evaluations: w.evaluations, approvals: w.approvals, work: w.work, evidence: w.evidence, outcomes: w.outcomes, moats: w.moats, tasks: w.tasks, audit: [], events: [], outbox: w.outbox, rows: w.rows, imports: w.imports, forecasts: w.forecasts, idempotency: [], jobs: [] }) as never;

describe("workspace storage is encrypted at rest", () => {
  it("every stored value is sealed; nothing readable sits in storage; it round-trips", async () => {
    const raw = memoryKv();
    const written: string[] = [];
    const spy = { ...raw, put: async (e: Record<string, string>) => (written.push(...Object.values(e)), raw.put(e)) };
    const kv = sealedKv(spy, vaultProvider(new Uint8Array(32).fill(6))("tenant:abc"));
    await saveState(kv, state());
    expect(written.length).toBeGreaterThan(3);
    expect(written.every((v) => v.startsWith("enc1:"))).toBe(true);
    expect(written.join("")).not.toContain("Sealed Co");
    expect(written.join("")).not.toContain("Ada Admin");
    const back = await loadState(kv);
    expect(back?.tenants[0].name).toBe("Sealed Co");
  });
  it("reads a workspace saved before encryption and seals it on the next save", async () => {
    const raw = memoryKv();
    await saveState(raw, state()); // legacy, plaintext
    const kv = sealedKv(raw, vaultProvider(new Uint8Array(32).fill(6))("tenant:abc"));
    const st = await loadState(kv);
    expect(st?.members[0].name).toBe("Ada Admin");
    await saveState(kv, st!);
    expect((await raw.get("meta"))!.startsWith("enc1:")).toBe(true);
  });
  it("another object's key cannot read it", async () => {
    const raw = memoryKv();
    await saveState(sealedKv(raw, vaultProvider(new Uint8Array(32).fill(6))("tenant:abc")), state());
    await expect(loadState(sealedKv(raw, vaultProvider(new Uint8Array(32).fill(6))("tenant:xyz")))).rejects.toThrow();
  });
});
