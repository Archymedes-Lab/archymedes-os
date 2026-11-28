/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally in tests */
import { describe, expect, it, vi } from "vitest";
import { EnterpriseApi } from "../src/api";
import { fetchProjectContext, parseSharedContext, unworkedPriorities } from "../src/shared-context";
import { vaultProvider } from "../src/vault";
import { CO_A, seedState } from "./fixture-seed";

const KEY = "ctxk_ab12cd34_s3cretS3cretS3cret";
const RAW = {
  project: "archymedes-os",
  name: "Archymedes OS",
  revision: 7,
  head_hash: "7ad6936744ee38f04df43cf12c71be30e566e32ff10bd7241c76cdd24bf7654b",
  goal: { text: "An Orion-based enterprise OS\u0007 for measurable goals", set_by: "claude-code:chris", updated_at: "2026-11-24T09:01:25.346Z" },
  priorities: [
    { id: "hosted-oidc", rank: 2, title: "Replace the local pilot backend with OIDC tokens", detail: "" },
    { id: "compass-phase0", rank: 1, title: "Verify live Compass schemas, auth and workspace isolation", detail: "Source: compass-adapter.ts" },
  ],
  decisions: [{ id: "d-1", title: "Ship web edition first", approved_by: "sonia" }],
  owners: [{ area: "web", owner: "chris" }],
  sources: [{ id: "gh", title: "Repo", url: "https://github.com/x/y" }, { id: "bad", title: "Bad", url: "javascript:alert(1)" }],
};
const rpc = (structuredContent: unknown, status = 200) => ({ status, json: async () => ({ jsonrpc: "2.0", id: 1, result: { structuredContent } }) });

describe("shared context from ctx-engine", () => {
  it("is validated as data: control characters dropped, unsafe links removed, priorities in rank order", () => {
    const c = parseSharedContext(RAW, "archymedes-os");
    expect(c.goal?.text).toBe("An Orion-based enterprise OS for measurable goals");
    expect(c.priorities.map((p) => p.id)).toEqual(["compass-phase0", "hosted-oidc"]);
    expect(c.sources.map((s) => s.url)).toEqual(["https://github.com/x/y", null]);
    expect(c).toMatchObject({ revision: 7, headHash: RAW.head_hash, decisions: [{ title: "Ship web edition first", approvedBy: "sonia" }] });
    expect(() => parseSharedContext(null, "x")).toThrow();
  });

  it("calls get_project_context with the key as a bearer token and explains refusals", async () => {
    const f = vi.fn(async () => rpc(RAW));
    expect(await fetchProjectContext(f, KEY, "archymedes-os", "https://ctx.test")).toEqual(RAW);
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://ctx.test/mcp");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body).params).toMatchObject({ name: "get_project_context", arguments: { project: "archymedes-os" } });
    await expect(fetchProjectContext(f, "not-a-key", "archymedes-os")).rejects.toThrow(/ctx key/);
    await expect(fetchProjectContext(f, KEY, "Bad Slug")).rejects.toThrow(/Project names/);
    await expect(fetchProjectContext(async () => ({ status: 401, json: async () => ({}) }), KEY, "p")).rejects.toThrow(/refused/);
    await expect(fetchProjectContext(async () => ({ status: 200, json: async () => ({ result: { isError: true, content: [{ text: "project not found" }] } }) }), KEY, "p")).rejects.toThrow(/No readable project/);
    await expect(fetchProjectContext(async () => Promise.reject(new Error("offline")), KEY, "p")).rejects.toThrow(/did not answer/);
  });

  it("finds agreed priorities that no open task is working on", () => {
    const c = parseSharedContext(RAW, "archymedes-os");
    expect(unworkedPriorities(c, []).map((p) => p.id)).toEqual(["compass-phase0", "hosted-oidc"]);
    expect(unworkedPriorities(c, [{ title: "Verify Compass schemas against live", status: "doing" }]).map((p) => p.id)).toEqual(["hosted-oidc"]);
    expect(unworkedPriorities(c, [{ title: "x", status: "todo", origin: "align.archymedes-os.hosted-oidc" }]).map((p) => p.id)).toEqual(["compass-phase0"]);
  });
});

describe("shared context in a workspace", () => {
  const now = () => "2026-11-20T08:00:00.000Z";
  const setup = (fetchImpl = vi.fn(async () => RAW as unknown)) => {
    const api = new EnterpriseApi(seedState(now()), { now, vault: vaultProvider(new Uint8Array(32).fill(5)), contextFetch: fetchImpl });
    const call = (actor: string, method: "GET" | "POST", path: string, body?: unknown, extra = {}) => api.handle(actor, { method, path: `/v1/workspaces/${CO_A.ws}${path}`, ...(body === undefined ? {} : { body }), ...extra }) as Promise<any>;
    return { api, call, fetchImpl };
  };

  it("an admin links a project; the key and the context are stored sealed and the key is never returned", async () => {
    const { api, call, fetchImpl } = setup();
    expect((await call(CO_A.lead, "POST", "/shared-context", { project: "archymedes-os", key: KEY })).status).toBe(403);
    const r = await call(CO_A.admin, "POST", "/shared-context", { project: "archymedes-os", key: KEY }, { idempotencyKey: "link-1" });
    expect(r.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledWith(KEY, "archymedes-os");
    const v = (await call(CO_A.operator, "GET", "/shared-context")).body;
    expect(v).toMatchObject({ connected: true, canConnect: false, project: "archymedes-os", keyHint: "cret", revision: 7, context: { goal: { text: expect.stringContaining("Orion") } }, storage: { alg: "A256GCM" } });
    expect(JSON.stringify(v)).not.toContain(KEY);
    const stored = JSON.stringify(api.snapshot());
    for (const secret of [KEY, "Orion-based", "Compass schemas", "Ship web edition"]) expect(stored).not.toContain(secret);
    expect(stored).toContain("rev 7 · head 7ad6936744ee");
  });

  it("turns unworked shared priorities into recommendations, once each", async () => {
    const { call } = setup();
    await call(CO_A.admin, "POST", "/shared-context", { project: "archymedes-os", key: KEY });
    const recs = (await call(CO_A.lead, "GET", "/directive")).body.recommendations.filter((r: any) => r.kind === "align");
    expect(recs.map((r: any) => r.title)).toEqual(["Verify live Compass schemas, auth and workspace isolation", "Replace the local pilot backend with OIDC tokens"]);
    const a = await call(CO_A.lead, "POST", `/directive/${recs[0].key}/accept`, {});
    expect(a.status).toBe(200);
    const after = (await call(CO_A.lead, "GET", "/directive")).body.recommendations.filter((r: any) => r.kind === "align");
    expect(after.map((r: any) => r.key)).toEqual([recs[1].key]);
  });

  it("a key that cannot read the project is not stored; disconnecting removes everything", async () => {
    const failing = vi.fn(async () => {
      throw new (await import("../src/shared-context")).SharedContextError("not_found", "No readable project");
    });
    const bad = setup(failing as never);
    expect((await bad.call(CO_A.admin, "POST", "/shared-context", { project: "nope", key: KEY })).status).toBe(404);
    expect((await bad.call(CO_A.admin, "GET", "/shared-context")).body.connected).toBe(false);
    expect((await bad.call(CO_A.admin, "POST", "/shared-context", { project: "x", key: "ctxk_short" })).status).toBe(400);

    const { api, call } = setup();
    await call(CO_A.admin, "POST", "/shared-context", { project: "archymedes-os", key: KEY });
    expect((await call(CO_A.operator, "POST", "/shared-context/sync", {})).status).toBe(200);
    expect((await call(CO_A.admin, "POST", "/shared-context/disconnect", {})).status).toBe(200);
    expect((await call(CO_A.admin, "GET", "/shared-context")).body.connected).toBe(false);
    expect(api.snapshot().sharedContext).toEqual([]);
  });
});
