import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { vaultProvider } from "@archymedes/engine/vault";
import { ctxRelay } from "../src/ctx-relay";
import { loadState, memoryKv, saveState, sealedKv } from "../src/store";

describe("cloud storage invariants", () => {
  it("any state survives save and load through encrypted storage, at any chunk size, and nothing readable is written", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.record({ id: fc.uuid(), note: fc.string({ maxLength: 200 }) }), { maxLength: 40 }), fc.integer({ min: 64, max: 4096 }), async (items, maxBytes) => {
        const raw = memoryKv();
        const written: string[] = [];
        const spy = { ...raw, put: async (e: Record<string, string>) => (written.push(...Object.values(e)), raw.put(e)) };
        const kv = sealedKv(spy, vaultProvider(new Uint8Array(32).fill(7))("tenant:x"));
        const state = { schemaVersion: 1, seq: items.length, tenants: [{ id: "MARKER-TENANT" }], tasks: items.map((i) => ({ ...i, title: `MARKER-${i.id}` })), audit: [] } as never;
        await saveState(kv, state, maxBytes);
        expect(written.every((v) => v.startsWith("enc1:"))).toBe(true);
        expect(written.join("")).not.toContain("MARKER");
        expect(await loadState(kv)).toEqual(state);
      }),
      { numRuns: 60 },
    );
  });
});

describe("ctx relay invariants", () => {
  it("never forwards a request that is not from the app's own origin with its header", async () => {
    await fc.assert(
      fc.asyncProperty(fc.option(fc.webUrl(), { nil: null }), fc.boolean(), fc.string({ maxLength: 40 }), async (origin, header, project) => {
        const up = vi.fn(async () => new Response("{}"));
        const headers: Record<string, string> = { Authorization: "Bearer ctxk_ab12cd34_s3cretS3cretS3cret", "Content-Type": "application/json" };
        if (origin) headers.Origin = origin;
        if (header) headers["X-Archymedes"] = "1";
        const r = await ctxRelay(new Request("https://os.test/api/ctx", { method: "POST", headers, body: JSON.stringify({ project }) }), { PUBLIC_ORIGIN: "https://os.test" }, up as unknown as typeof fetch, Math.random() * 1e12);
        const allowed = origin === "https://os.test" && header;
        if (!allowed) {
          expect(r.status).toBe(403);
          expect(up).not.toHaveBeenCalled();
        }
        expect(r.status).toBeLessThan(600);
      }),
      { numRuns: 120 },
    );
  });
});
