import { describe, expect, it } from "vitest";
import { OrionError, OrionLive } from "../../src/live/orion";
import { CompassLive, CompassError } from "../../src/live/compass";
import { decide, verdictOf } from "../../src/live/decide";

type Call = { url: string; init?: RequestInit };
function fake(handler: (c: Call, n: number) => Response) {
  const calls: Call[] = [];
  const f = ((u: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(u), init };
    calls.push(c);
    return Promise.resolve(handler(c, calls.length));
  }) as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
const noSleep = async () => undefined;

const SCORES = [
  { optionId: "a", factorId: "rev", value: 6, probabilityConfidence: 0.7 },
  { optionId: "a", factorId: "risk", value: 2, probabilityConfidence: 0.6 },
  { optionId: "b", factorId: "rev", value: 1, probabilityConfidence: 0.7 },
  { optionId: "b", factorId: "risk", value: 1, probabilityConfidence: 0.6 },
];
const INPUT = {
  title: "Which connector first",
  context: "Archymedes pilot: which connector should the outcome ledger ship first?",
  stakes: "normal" as const,
  options: [{ id: "a", label: "Stripe first" }, { id: "b", label: "Calendar first" }],
  factors: [{ id: "rev", label: "Measures revenue", weight: 0.7 }, { id: "risk", label: "Low risk", weight: 0.3 }],
};

describe("OrionLive", () => {
  it("calls the deployed proxy path with the live contract", async () => {
    const { f, calls } = fake(() => json({ scores: SCORES, ai: { provider: "typesafe", model: "jev-1.14.0" } }));
    const o = new OrionLive({ fetch: f, sleep: noSleep });
    const r = await o.scoreFactors({ context: "c", options: INPUT.options, factors: INPUT.factors });
    expect(calls[0].url).toBe("https://oriondelphi.xyz/api/orion/decision/score-factors");
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ stakes: "normal", options: INPUT.options });
    expect(r.ai?.model).toBe("jev-1.14.0");
  });

  it("refuses requests the live contract would reject, before calling", async () => {
    const { f, calls } = fake(() => json({}));
    const o = new OrionLive({ fetch: f });
    await expect(o.scoreFactors({ context: "c", options: [{ id: "a", label: "x".repeat(81) }, { id: "b", label: "B" }], factors: [{ id: "f", label: "F" }] })).rejects.toMatchObject({ code: "invalid" });
    await expect(o.scoreFactors({ context: "c", options: [1, 2, 3, 4, 5].map((i) => ({ id: `o${i}`, label: "L" })), factors: [{ id: "f", label: "F" }] })).rejects.toThrow("2-4 options");
    expect(calls.length).toBe(0);
  });

  it("signs in with the account, keeps the cookie, and signs in again once on signed_out", async () => {
    let session = 0;
    const { f, calls } = fake((c) => {
      if (c.url.endsWith("/auth/login")) return new Response("{}", { status: 200, headers: { "set-cookie": `orion_session=s${++session}; Path=/; HttpOnly` } });
      const cookie = (c.init?.headers as Record<string, string>).Cookie;
      if (cookie === "orion_session=s1") return json({ error: "Sign in to use ORION", code: "signed_out" }, 401);
      return json({ scores: SCORES });
    });
    const o = new OrionLive({ fetch: f, account: { email: "ops@example.com", password: "pw-123456789" }, sleep: noSleep });
    await o.scoreFactors({ context: "c", options: INPUT.options, factors: INPUT.factors });
    expect(calls.map((c) => c.url.split("/api/orion/")[1])).toEqual(["auth/login", "decision/score-factors", "auth/login", "decision/score-factors"]);
    expect(o.signedIn).toBe(true);
  });

  it("guest limit and support path become typed errors; 429 retries with Retry-After", async () => {
    const guest = fake(() => json({ error: "Sign in to keep deciding", code: "guest_limit" }, 401));
    await expect(new OrionLive({ fetch: guest.f }).scoreFactors({ context: "c", options: INPUT.options, factors: INPUT.factors })).rejects.toMatchObject({ code: "guest_limit" });
    const support = fake(() => json({ error: "Support path required" }, 422));
    await expect(new OrionLive({ fetch: support.f }).scoreFactors({ context: "c", options: INPUT.options, factors: INPUT.factors })).rejects.toBeInstanceOf(OrionError);
    const waits: number[] = [];
    const busy = fake((_, n) => (n === 1 ? json({}, 429, { "retry-after": "2" }) : json({ scores: SCORES })));
    await new OrionLive({ fetch: busy.f, sleep: async (ms) => void waits.push(ms) }).scoreFactors({ context: "c", options: INPUT.options, factors: INPUT.factors });
    expect(waits).toEqual([2000]);
  });
});

describe("decide (live AI + vendored Orion engine)", () => {
  it("the engine half is deterministic for given scores", () => {
    const v = verdictOf(INPUT, SCORES);
    expect(v.pick).toBe("a");
    expect(v.ranking[0].id).toBe("a");
    expect(verdictOf(INPUT, SCORES)).toEqual(v);
  });

  it("asks Orion to word the aftermath of the pick with the model Orion's contract expects", async () => {
    const { f, calls } = fake((c) =>
      c.url.endsWith("score-factors") ? json({ scores: SCORES, ai: { provider: "typesafe", model: "jev-1.14.0" } }) : json({ steps: [{ likely: "L", goodTurn: "G", hardTurn: "H" }] }),
    );
    const d = await decide(new OrionLive({ fetch: f, sleep: noSleep }), { ...INPUT, aftermath: true });
    expect(d.pick).toBe("a");
    expect(d.aftermath).toEqual([{ likely: "L", goodTurn: "G", hardTurn: "H" }]);
    expect(d.aftermathSource).toBe("orion-ai");
    const body = JSON.parse(String(calls[1].init?.body));
    expect(body).toMatchObject({ optionId: "a", mode: "serious", stakes: "normal", safety: "normal", title: INPUT.title });
    // Orion's contract: every outcome references each factor exactly once.
    for (const o of body.options) for (const oc of o.outcomes) expect(oc.factors.map((x: { factorId: string }) => x.factorId).sort()).toEqual(["rev", "risk"]);
  });

  it("a failed aftermath keeps the verdict and says why", async () => {
    const { f } = fake((c) => (c.url.endsWith("score-factors") ? json({ scores: SCORES }) : json({ error: "Sign in to keep deciding", code: "guest_limit" }, 401)));
    const d = await decide(new OrionLive({ fetch: f, sleep: noSleep }), { ...INPUT, aftermath: true });
    expect(d.pick).toBe("a");
    expect(d.aftermathError).toContain("guest_limit");
    // As the deployed app does: Orion's own engine picture, worded locally.
    expect(d.aftermathSource).toBe("orion-local");
    expect(d.aftermath!.length).toBeGreaterThan(0);
    expect(d.aftermath![0].goodTurn).toMatch(/Goes well: \d+% likely/);
  });

  it("Orion's fallback (steps: null) is reported and worded locally", async () => {
    const { f } = fake((c) => (c.url.endsWith("score-factors") ? json({ scores: SCORES }) : json({ steps: null, fallback: true, fallbackReason: "no_model" })));
    const d = await decide(new OrionLive({ fetch: f, sleep: noSleep }), { ...INPUT, aftermath: true });
    expect(d.aftermathError).toBe("Orion's wording was unavailable (no_model)");
    expect(d.aftermathSource).toBe("orion-local");
  });
});

describe("CompassLive", () => {
  const TOKEN = "t".repeat(40);
  it("creates an agent-lane task with an action marker, and reconciles instead of duplicating", async () => {
    const created: Record<string, unknown>[] = [];
    const { f, calls } = fake((c) => {
      expect((c.init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
      if (c.url.endsWith("/api/state")) return json({ list: created.map((b, i) => ({ id: `T${i + 1}`, title: b.title, detail: b.detail, status: "open", lane: "agent" })), done: [] });
      if (c.url.endsWith("/api/tasks") && c.init?.method === "POST") {
        created.push(JSON.parse(String(c.init.body)));
        return json({ id: `T${created.length}` });
      }
      return json({ error: "no" }, 404);
    });
    const cl = new CompassLive({ token: TOKEN, fetch: f, projectId: "archymedes-os" });
    const input = { projectId: "archymedes-os", actionId: "vault:v1:forecast:fc-1", title: "Measure: pilot revenue", doneWhen: ["measured", "debriefed"], assignee: "chris", dueAt: "2027-01-01T00:00:00Z" };
    const a = await cl.createTask("v1", input);
    const b = await cl.createTask("v1", input);
    expect(a.id).toBe("T1");
    expect(b.id).toBe("T1");
    expect(created.length).toBe(1);
    expect(created[0]).toMatchObject({ lane: "agent", track: "data_loop", projectId: "archymedes-os", doneWhen: "measured; debriefed", steps: ["measured", "debriefed"] });
    expect(String(created[0].detail)).toContain("[action:vault:v1:forecast:fc-1]");
    expect(calls.filter((c) => c.url.endsWith("/api/tasks")).length).toBe(1);
  });

  it("surfaces Compass's own refusals", async () => {
    const { f } = fake(() => json({ error: "Agent write limit for today reached" }, 429));
    await expect(new CompassLive({ token: TOKEN, fetch: f }).setStatus("T1", "done")).rejects.toThrow(CompassError);
    await expect(new CompassLive({ token: TOKEN, fetch: f }).debrief({ taskId: "T1", result: "better", effort: 9, defensibility: 3, quality: 3 })).rejects.toThrow("effort");
  });
});
