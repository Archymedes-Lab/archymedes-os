/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally in tests */
import { describe, expect, it, vi } from "vitest";
import { EnterpriseApi } from "../src/api";
import { parseSuggestion } from "../src/ai";
import { vaultProvider } from "../src/vault";
import { CO_A, seedState } from "./fixture-seed";

const KEY = "sk-or-v1-abcdefghijklmnop1234";
const now = () => "2026-11-20T08:00:00.000Z";
const reply = (content: unknown) => ({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage: { prompt_tokens: 120, completion_tokens: 80 } });

function setup(policy: "none" | "aggregates_only" | "redacted_records" = "aggregates_only", answer: unknown = { summary: "Whether to raise annual prices", goalName: "Grow recognized revenue 12% next quarter", options: [{ name: "Raise only for new customers", why: "protects renewals" }], factors: [{ name: "Renewal sensitivity", why: "x" }], risks: ["Churn at renewal"], questions: [{ text: "How many renew this quarter?", why: "y" }] }) {
  const sent: any[] = [];
  const http = vi.fn(async (url: string, init: { method: string; body?: string }) => {
    if (url.endsWith("/key")) return { status: 200, json: async () => ({}) };
    sent.push(JSON.parse(init.body!));
    return { status: 200, json: async () => reply(answer) };
  });
  const st = seedState(now());
  st.profiles = st.profiles.map((p) => (p.tenantId === CO_A.tenant ? { ...p, aiDataPolicy: policy } : p));
  const api = new EnterpriseApi(st, { now, vault: vaultProvider(new Uint8Array(32).fill(1)), http, publicOrigin: "https://os.test" });
  const call = (actor: string, method: "GET" | "POST", path: string, body?: unknown, extra = {}) => api.handle(actor, { method, path: `/v1/workspaces/${CO_A.ws}${path}`, ...(body === undefined ? {} : { body }), ...extra }) as Promise<any>;
  return { api, call, http, sent };
}

describe("models through OpenRouter", () => {
  it("an admin connects a key; it is checked, sealed, never returned, and only its hint is visible", async () => {
    const { api, call } = setup();
    expect((await call(CO_A.lead, "POST", "/ai", { key: KEY, model: "anthropic/claude-haiku" })).status).toBe(403);
    expect((await call(CO_A.admin, "POST", "/ai", { key: "nope", model: "anthropic/claude-haiku" })).status).toBe(400);
    expect((await call(CO_A.admin, "POST", "/ai", { key: KEY, model: "anthropic/claude-haiku" }, { idempotencyKey: "k1" })).status).toBe(201);
    const v = (await call(CO_A.lead, "GET", "/ai")).body;
    expect(v).toMatchObject({ connected: true, model: "anthropic/claude-haiku", keyHint: "1234", policy: "aggregates_only" });
    expect(JSON.stringify(api.snapshot())).not.toContain(KEY);
  });
  it("refines a decision: the model structures, the engine still reads; what is sent follows the policy", async () => {
    const { api, call, sent } = setup("aggregates_only");
    await call(CO_A.admin, "POST", "/ai", { key: KEY, model: "anthropic/claude-haiku" });
    const r = await call(CO_A.lead, "POST", "/ai/understand", { text: "should we raise prices on annual plans" });
    expect(r.status).toBe(200);
    expect(r.body.understanding.kind).toBe("yes_no");
    expect(r.body.ai).toMatchObject({ summary: "Whether to raise annual prices", goalId: CO_A.objective, options: [{ name: "Raise only for new customers" }] });
    const user = JSON.parse(sent[0].messages[1].content);
    expect(user.said).toBe("should we raise prices on annual plans");
    expect(user.openWork).toBeUndefined(); // aggregates only: no task titles
    expect((await call(CO_A.lead, "GET", "/ai")).body.usageToday).toMatchObject({ calls: 1, promptTokens: 120 });
    const stored = JSON.stringify(api.snapshot());
    expect(stored).not.toContain("raise prices on annual plans"); // not in the audit trail or replay cache
  });
  it("sends nothing when the policy is none, and refuses after the daily cap", async () => {
    const off = setup("none");
    await off.call(CO_A.admin, "POST", "/ai", { key: KEY, model: "anthropic/claude-haiku" });
    expect((await off.call(CO_A.lead, "POST", "/ai/understand", { text: "should we raise prices" })).status).toBe(403);
    expect(off.sent).toEqual([]);
    const on = setup();
    await on.call(CO_A.admin, "POST", "/ai", { key: KEY, model: "anthropic/claude-haiku" });
    on.api.snapshot(); // state is live in the api
    for (let i = 0; i < 200; i++) await on.call(CO_A.lead, "POST", "/ai/understand", { text: "should we raise prices" });
    expect((await on.call(CO_A.lead, "POST", "/ai/understand", { text: "should we raise prices" })).status).toBe(429);
  }, 60_000); // 200 calls to reach the cap
  it("drops anything off-shape from a model reply and never accepts an unknown goal", () => {
    const s = parseSuggestion(reply('Sure! {"summary":"x","goalName":"Invented goal","options":[{"name":"A","why":"b"},{"bad":1}],"risks":[1,"r"]}'), "m/x", ["Real goal"]);
    expect(s).toMatchObject({ summary: "x", goalName: null, options: [{ name: "A", why: "b" }], risks: ["r"] });
    expect(() => parseSuggestion(reply("not json"), "m/x", [])).toThrow();
  });
});
