import { describe, expect, it } from "vitest";
import { agentStep, QuotaCore, type Quota } from "../src/agent";

const ORIGIN = "https://os.archymedes.xyz";
const env = { PUBLIC_ORIGIN: ORIGIN, OS_AGENT_OPENROUTER_KEY: "sk-or-v1-test" };
const ok: Quota = { take: async () => ({ ok: true }) };
const req = (body: unknown, headers: Record<string, string> = { Origin: ORIGIN, "X-Archymedes": "1", "CF-Connecting-IP": "1.2.3.4" }) =>
  new Request(`${ORIGIN}/api/agent`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const openrouter = (status: number, body: unknown) => {
  const calls: { url: string; init: RequestInit }[] = [];
  return { calls, f: async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify(body), { status })) };
};
const good = { messages: [{ role: "user", content: "what's next?" }] };

describe("POST /api/agent", () => {
  it("one model step: fixed model, prompt and tools; the key stays server-side", async () => {
    const or = openrouter(200, { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "c", function: { name: "get_overview", arguments: "{}" } }] } }] });
    const r = await agentStep(req(good), env, ok, or.f);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "get_overview" }] });
    const sent = JSON.parse(String(or.calls[0].init.body));
    expect(sent.model).toBe("openai/gpt-6-luna");
    expect(sent.messages[0].role).toBe("system");
    expect(sent.tools.length).toBeGreaterThan(10);
    expect((or.calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk-or-v1-test");
    expect(sent.provider).toEqual({ data_collection: "deny" });
  });

  it("off without a key; refuses other sites; validates the conversation", async () => {
    expect((await agentStep(req(good), { PUBLIC_ORIGIN: ORIGIN }, ok)).status).toBe(501);
    expect((await agentStep(req(good, { Origin: "https://evil.example", "X-Archymedes": "1" }), env, ok)).status).toBe(403);
    expect((await agentStep(req(good, { Origin: ORIGIN }), env, ok)).status).toBe(403);
    expect((await agentStep(req({ messages: [{ role: "system", content: "x" }] }), env, ok)).status).toBe(400);
    expect((await agentStep(req("{nope"), env, ok)).status).toBe(400);
  });

  it("quotas: per visitor and in total, per day", async () => {
    const rows = new Map<string, number>();
    const sql = {
      exec(q: string, ...p: (string | number)[]) {
        if (q.startsWith("SELECT")) return { toArray: () => (rows.has(`${p[0]}|${p[1]}`) ? [{ n: rows.get(`${p[0]}|${p[1]}`) }] : []) };
        if (q.startsWith("INSERT")) rows.set(`${p[0]}|${p[1]}`, (rows.get(`${p[0]}|${p[1]}`) ?? 0) + 1);
        if (q.startsWith("DELETE")) for (const k of [...rows.keys()]) if (k.includes("|m:") && !k.endsWith(String(p[1]).replace("m:%", "").replace(/^%?/, "")) && !k.split("|")[1].endsWith(String(p[1]).split("%")[1])) rows.delete(k);
        return { toArray: () => [] };
      },
    };
    let minute = "2026-11-27T10:00";
    const q = new QuotaCore(sql, () => "2026-11-27", () => minute);
    expect(await q.take("a", 2, 3)).toEqual({ ok: true });
    expect(await q.take("a", 2, 3)).toEqual({ ok: true });
    expect(await q.take("a", 2, 3)).toEqual({ ok: false, reason: "visitor" });
    expect(await q.take("b", 2, 3)).toEqual({ ok: true });
    expect(await q.take("c", 2, 3)).toEqual({ ok: false, reason: "total" });
    // Bursts: at most N steps a minute, then the next minute opens again.
    expect(await q.take("d", 99, 99, 2)).toEqual({ ok: true });
    expect(await q.take("d", 99, 99, 2)).toEqual({ ok: true });
    expect(await q.take("d", 99, 99, 2)).toEqual({ ok: false, reason: "burst" });
    minute = "2026-11-27T10:01";
    expect(await q.take("d", 99, 99, 2)).toEqual({ ok: true });
    const limited = await agentStep(req(good), env, { take: async () => ({ ok: false, reason: "visitor" }) });
    expect(limited.status).toBe(429);
  });

  it("provider failures become clear errors", async () => {
    expect((await agentStep(req(good), env, ok, openrouter(401, {}).f)).status).toBe(502);
    expect(((await (await agentStep(req(good), env, ok, openrouter(402, {}).f)).json()) as { error: { code: string } }).error.code).toBe("no_credit");
    expect((await agentStep(req(good), env, ok, openrouter(429, {}).f)).status).toBe(429);
    expect((await agentStep(req(good), env, ok, async () => { throw new Error("down"); })).status).toBe(502);
  });
});
