/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally in tests */
import { describe, expect, it } from "vitest";
import { buildWorkspace } from "@archymedes/engine/templates";
import { vaultProvider } from "@archymedes/engine/vault";
import { memoryKv } from "../src/store";
import { TenantCore } from "../src/tenant";

const now = () => "2026-11-25T08:00:00.000Z";
let n = 0;
const id = (p: string) => `${p}-${++n}`;

describe("moving a workspace to the cloud keeps its task context readable", () => {
  it("re-seals transferred notes under the cloud workspace key and never stores them in plain text", async () => {
    const w = buildWorkspace({ companyName: "Moved Co", businessModel: "subscription", currency: "USD", timezone: "UTC", fiscalYearStartMonth: 1, admin: { name: "Ada Admin", title: "" }, sampleData: true }, now(), id);
    const task = w.tasks[0];
    const admin = w.members.find((m) => m.role === "admin")!;
    w.noteTransfers = [{ taskId: task.id, id: "note-1", at: now(), by: admin.id, payload: JSON.stringify({ text: "Acme wants annual pricing", facts: { people: [], dates: [], amounts: [], percents: [], tasks: [], goals: [], signals: ["customer"], blocker: null } }) }];
    const base = memoryKv();
    const written: string[] = [];
    const kv = { ...base, put: async (e: Record<string, string>) => (written.push(...Object.values(e)), base.put(e)) };
    const core = new TenantCore(kv, now, vaultProvider(new Uint8Array(32).fill(4)));
    await core.init(w);
    const r: any = await core.handle(admin.id, { method: "GET", path: `/v1/workspaces/${w.tenant.workspaceId}/tasks/${task.id}/notes` });
    expect(r.status).toBe(200);
    expect(r.body.notes[0]).toMatchObject({ text: "Acme wants annual pricing", byName: "Ada Admin" });
    expect(written.length).toBeGreaterThan(0);
    expect(written.join("")).not.toContain("Acme");
  });

  it("a note sealed under another key shows as unreadable instead of failing the task", async () => {
    const w = buildWorkspace({ companyName: "Other Co", businessModel: "subscription", currency: "USD", timezone: "UTC", fiscalYearStartMonth: 1, admin: { name: "Ada Admin", title: "" }, sampleData: true }, now(), id);
    const task = w.tasks[0];
    const admin = w.members.find((m) => m.role === "admin")!;
    const foreign = await vaultProvider(new Uint8Array(32).fill(8))(w.tenant.id);
    task.notes = [{ id: "n-old", at: now(), by: admin.id, sealed: await foreign.seal(JSON.stringify({ text: "old", facts: {} })) }];
    const core = new TenantCore(memoryKv(), now, vaultProvider(new Uint8Array(32).fill(4)));
    await core.init(w);
    const r: any = await core.handle(admin.id, { method: "GET", path: `/v1/workspaces/${w.tenant.workspaceId}/tasks/${task.id}/notes` });
    expect(r.status).toBe(200);
    expect(r.body.notes[0]).toMatchObject({ unreadable: true, text: "" });
    expect(r.body.suggestions).toEqual([]);
  });
});
