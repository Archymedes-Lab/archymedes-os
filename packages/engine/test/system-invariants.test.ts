/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EnterpriseApi } from "../src/api";
import type { EnterpriseState, EntRequest, EntResponse } from "../src/api-types";
import { levelFor } from "../src/progress";
import { vaultProvider } from "../src/vault";
import { CO_A, CO_B, seedState } from "./fixture-seed";

/**
 * The whole system under random use. fast-check generates sequences of real
 * operations (every role, both workspaces, every process: tasks, blockers,
 * proof, debriefs, drops, context notes, recommendations, goals, shared context,
 * models, reads) and after EVERY step the guarantees below must hold. A failure
 * shrinks to the shortest sequence that breaks one.
 */

const SECRET = "ZQ-SECRET";
const CTX_KEY = "ctxk_abc123_s3cretS3cretS3cret";
const AI_KEY = "sk-or-v1-zzzzzzzzzzzzzzzz9999";
const ACTORS_A = [CO_A.admin, CO_A.exec, CO_A.lead, CO_A.operator, CO_A.finance, CO_A.auditor] as const;
const ACTORS_B = [CO_B.admin, CO_B.lead] as const;
const STATUSES = new Set(["todo", "doing", "blocked", "done", "dropped"]);

type Op =
  | { k: "createTask"; title: string; owner: number; impact: number; effort: number; goal: boolean }
  | { k: "status"; pick: number; to: "todo" | "doing" | "blocked" }
  | { k: "block"; pick: number }
  | { k: "resolve"; pick: number }
  | { k: "done"; pick: number }
  | { k: "debrief"; pick: number; actual: number }
  | { k: "drop"; pick: number }
  | { k: "note"; pick: number; n: number }
  | { k: "assign"; pick: number; owner: number }
  | { k: "accept"; pick: number }
  | { k: "dismiss"; pick: number }
  | { k: "assignAll" }
  | { k: "goal"; name: string; fill: boolean }
  | { k: "autofill"; pick: number }
  | { k: "linkCtx" }
  | { k: "syncCtx" }
  | { k: "aiConnect" }
  | { k: "aiAsk"; text: string }
  | { k: "read"; path: "/tasks" | "/directive" | "/progress" | "/today" | "/activity?since=2000-01-01T00:00:00.000Z" | "/shared-context" | "/ai" | "/objectives" }
  | { k: "understand"; text: string };

const words = fc.constantFrom("raise prices", "hire an SDR", "fix onboarding", "call renewals", "cut churn", "launch referral", "pilot annual plan");
const w = <T,>(weight: number, arbitrary: fc.Arbitrary<T>) => ({ weight, arbitrary });
const op: fc.Arbitrary<Op> = fc.oneof(
  w(3, fc.record({ k: fc.constant("createTask" as const), title: words, owner: fc.nat(7), impact: fc.integer({ min: 1, max: 5 }), effort: fc.integer({ min: 1, max: 15 }), goal: fc.boolean() })),
  w(3, fc.record({ k: fc.constant("status" as const), pick: fc.nat(), to: fc.constantFrom("todo" as const, "doing" as const, "blocked" as const) })),
  w(3, fc.record({ k: fc.constant("block" as const), pick: fc.nat() })),
  w(3, fc.record({ k: fc.constant("resolve" as const), pick: fc.nat() })),
  w(3, fc.record({ k: fc.constant("done" as const), pick: fc.nat() })),
  w(3, fc.record({ k: fc.constant("debrief" as const), pick: fc.nat(), actual: fc.integer({ min: 1, max: 5 }) })),
  w(2, fc.record({ k: fc.constant("drop" as const), pick: fc.nat() })),
  w(3, fc.record({ k: fc.constant("note" as const), pick: fc.nat(), n: fc.nat(999) })),
  w(2, fc.record({ k: fc.constant("assign" as const), pick: fc.nat(), owner: fc.nat(7) })),
  w(1, fc.record({ k: fc.constant("accept" as const), pick: fc.nat() })),
  w(1, fc.record({ k: fc.constant("dismiss" as const), pick: fc.nat() })),
  w(1, fc.constant({ k: "assignAll" as const })),
  w(1, fc.record({ k: fc.constant("goal" as const), name: fc.constantFrom("Get new customers", "Grow revenue", "Cut refunds"), fill: fc.boolean() })),
  w(1, fc.record({ k: fc.constant("autofill" as const), pick: fc.nat() })),
  w(1, fc.constant({ k: "linkCtx" as const })),
  w(1, fc.constant({ k: "syncCtx" as const })),
  w(1, fc.constant({ k: "aiConnect" as const })),
  w(1, fc.record({ k: fc.constant("aiAsk" as const), text: words.map((w) => `should we ${w} ${SECRET}-ai`) })),
  w(1, fc.record({ k: fc.constant("read" as const), path: fc.constantFrom("/tasks" as const, "/directive" as const, "/progress" as const, "/today" as const, "/activity?since=2000-01-01T00:00:00.000Z" as const, "/shared-context" as const, "/ai" as const, "/objectives" as const) })),
  w(1, fc.record({ k: fc.constant("understand" as const), text: words.map((w) => `not sure if we should ${w} this quarter`) })),
);
const step = fc.record({ actor: fc.nat(7), tenantB: fc.boolean(), key: fc.boolean(), op });

function world() {
  let clock = Date.parse("2026-11-20T08:00:00.000Z");
  const now = () => new Date(clock).toISOString();
  const ctxFetch = async () => ({ project: "p", name: "P", revision: 3, head_hash: "a".repeat(64), goal: { text: `${SECRET}-ctx goal` }, priorities: [{ id: "p1", rank: 1, title: "Launch referral program for partners" }], decisions: [], owners: [], sources: [] });
  const http = async (url: string) => (url.endsWith("/key") ? { status: 200, json: async () => ({}) } : { status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ summary: "s", options: [{ name: "Pilot first", why: "w" }], factors: [], risks: [], questions: [] }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) });
  const api = new EnterpriseApi(seedState(now()), { now, vault: vaultProvider(new Uint8Array(32).fill(9)), contextFetch: ctxFetch, http, publicOrigin: "https://os.test" });
  return { api, tick: () => (clock += 37 * 60_000), now };
}

/** Every run starts from a working company: tasks in both workspaces, shared context and a model connected. */
async function prelude(api: EnterpriseApi) {
  const h = (actor: string, ws: string, method: EntRequest["method"], path: string, body?: unknown) => api.handle(actor, { method, path: `/v1/workspaces/${ws}${path}`, ...(body === undefined ? {} : { body }) });
  for (const [title, impact, effortDays] of [["Call the ten largest renewals", 4, 1], ["Fix onboarding emails", 3, 3], ["Write the pricing FAQ", 2, 8]] as const) {
    await h(CO_A.lead, CO_A.ws, "POST", "/tasks", { title, ownerId: CO_A.operator, impact, effortDays, goalId: CO_A.objective });
    await h(CO_B.lead, CO_B.ws, "POST", "/tasks", { title, impact, effortDays });
  }
  await h(CO_A.admin, CO_A.ws, "POST", "/shared-context", { project: "p", key: CTX_KEY });
  await h(CO_A.admin, CO_A.ws, "POST", "/ai", { key: AI_KEY, model: "anthropic/claude-haiku" });
}

const tasksOf = (st: EnterpriseState, tenant: string) => (st.tasks ?? []).filter((t) => t.tenantId === tenant);
const pickOf = <T,>(xs: T[], n: number) => (xs.length ? xs[n % xs.length] : undefined);

const STATS = new Map<string, number>();

describe("system invariants under random use", () => {
  it("every process keeps every guarantee, step after step", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 5, maxLength: 28 }), async (steps) => {
        const { api, tick } = world();
        await prelude(api);
        const revs = new Map<string, number>();
        const accepted = new Set<string>();
        let seqSeen = 0;
        let keyN = 0;
        for (const s of steps) {
          tick();
          const tenant = s.tenantB ? CO_B : CO_A;
          const actors: readonly string[] = s.tenantB ? ACTORS_B : ACTORS_A;
          const actor = actors[s.actor % actors.length];
          const other = s.tenantB ? CO_A.tenant : CO_B.tenant;
          const st0 = api.snapshot();
          const tasks = tasksOf(st0, tenant.tenant);
          const open = tasks.filter((t) => t.status !== "done" && t.status !== "dropped");
          const members = st0.members.filter((m) => m.tenantId === tenant.tenant);
          const call = async (method: EntRequest["method"], path: string, body?: unknown, idem = s.key) => {
            const req: EntRequest = { method, path: `/v1/workspaces/${tenant.ws}${path}`, ...(body === undefined ? {} : { body }), ...(idem && method !== "GET" ? { idempotencyKey: `k${++keyN}` } : {}) };
            const r = (await api.handle(actor, req)) as EntResponse<any>;
            // I1: nothing a person can do produces a server error.
            expect(r.status, `${method} ${path} → ${JSON.stringify(r.body).slice(0, 300)}`).toBeLessThan(500);
            // I2: a workspace never sees another's data.
            expect(JSON.stringify(r.body)).not.toContain(`"${other}"`);
            // I6: replaying the same request with the same key answers the same, and changes nothing.
            if (req.idempotencyKey) {
              const before = JSON.stringify(api.snapshot());
              const again = (await api.handle(actor, req)) as EntResponse<any>;
              expect(again.status).toBe(r.status);
              if (!/\/notes$|\/shared-context|\/ai(\/|$)/.test(path)) expect(again.body).toEqual(r.body);
              expect(JSON.stringify(api.snapshot())).toBe(before);
            }
            return r;
          };
          const t = (n: number) => pickOf(tasks, n);
          const o = s.op;
          let r: EntResponse<any> | null = null;
          switch (o.k) {
            case "createTask": {
              const owner = pickOf(members, o.owner);
              r = await call("POST", "/tasks", { title: `${o.title} ${o.owner}`, ownerId: owner?.id, impact: o.impact, effortDays: o.effort, ...(o.goal && tenant === CO_A ? { goalId: CO_A.objective } : {}) });
              break;
            }
            case "status":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}`, { status: o.to });
              break;
            case "block":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}/blockers`, { text: "Waiting on legal review" });
              break;
            case "resolve": {
              const x = pickOf(tasks.filter((y) => y.blockers.length), o.pick);
              if (x) r = await call("POST", `/tasks/${x.id}/blockers/${x.blockers[0].id}/resolve`, {});
              break;
            }
            case "done":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}/done`, { evidenceNote: "Live at /proof" });
              break;
            case "debrief":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}/debrief`, { actualImpact: o.actual, lesson: "ok", assetLeft: "A checklist" });
              break;
            case "drop":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}/drop`, { reason: "Not worth it" });
              break;
            case "note":
              if (t(o.pick)) r = await call("POST", `/tasks/${t(o.pick)!.id}/notes`, { text: `${SECRET}-${o.n} waiting on legal review of the $12k renewal` });
              break;
            case "assign": {
              const m = pickOf(members, o.owner);
              if (t(o.pick) && m) r = await call("POST", `/tasks/${t(o.pick)!.id}`, { ownerId: m.id });
              break;
            }
            case "accept":
            case "dismiss": {
              const d = (await call("GET", "/directive")).body;
              const rec = pickOf<any>(d.recommendations ?? [], o.pick);
              if (rec) {
                r = await call("POST", `/directive/${rec.key}/${o.k}`, {});
                if (r.status === 200 && o.k === "accept") accepted.add(`${tenant.tenant}|${rec.key}`);
              }
              break;
            }
            case "assignAll":
              r = await call("POST", "/directive/assign-all", {});
              break;
            case "goal": {
              const metric = st0.metrics.find((m) => m.tenantId === tenant.tenant);
              if (metric) r = await call("POST", "/objectives", { name: o.name, metricId: metric.id, direction: "increase", targetValue: 0, autofill: o.fill });
              break;
            }
            case "autofill": {
              const g = pickOf(st0.objectives.filter((x) => x.tenantId === tenant.tenant), o.pick);
              if (g) r = await call("POST", `/objectives/${g.id}/autofill`, {});
              break;
            }
            case "linkCtx":
              r = await call("POST", "/shared-context", { project: "p", key: CTX_KEY });
              break;
            case "syncCtx":
              r = await call("POST", "/shared-context/sync", {});
              break;
            case "aiConnect":
              r = await call("POST", "/ai", { key: AI_KEY, model: "anthropic/claude-haiku" });
              break;
            case "aiAsk":
              r = await call("POST", "/ai/understand", { text: o.text });
              break;
            case "read": {
              r = await call("GET", o.path);
              // I11: reading is deterministic and changes nothing.
              const before = JSON.stringify(api.snapshot());
              const again = await call("GET", o.path);
              expect(again.body).toEqual(r.body);
              expect(JSON.stringify(api.snapshot())).toBe(before);
              break;
            }
            case "understand":
              r = await call("GET", `/understand?text=${encodeURIComponent(o.text)}`);
              break;
          }

          if (process.env.INV_STATS) STATS.set(`${o.k}:${r ? Math.floor(r.status / 100) * 100 : "skip"}`, (STATS.get(`${o.k}:${r ? Math.floor(r.status / 100) * 100 : "skip"}`) ?? 0) + 1);
          const st = api.snapshot();
          const all = JSON.stringify(st);
          // I3: no secret, key or note text is ever stored readable: not in state, audit or replay cache.
          expect(all).not.toContain(SECRET);
          expect(all).not.toContain(CTX_KEY);
          expect(all).not.toContain(AI_KEY);
          // I4: the audit trail only grows, in order, and names real people (or the system).
          expect(st.audit.map((a) => a.seq)).toEqual([...st.audit.map((a) => a.seq)].sort((a, b) => a - b));
          expect(new Set(st.audit.map((a) => a.seq)).size).toBe(st.audit.length);
          expect(st.seq).toBeGreaterThanOrEqual(seqSeen);
          seqSeen = st.seq;
          for (const a of st.audit) if (a.actorId !== "system") expect(st.members.some((m) => m.id === a.actorId && m.tenantId === a.tenantId)).toBe(true);
          // I5: every task is in a legal state, and its revision never goes back.
          for (const x of st.tasks ?? []) {
            expect(STATUSES.has(x.status)).toBe(true);
            if (x.status === "done") expect(Boolean(x.evidenceNote && x.completedAt)).toBe(true);
            if (x.status === "dropped") expect(x.dropped).toBeTruthy();
            if (x.debrief) expect(x.status).toBe("done");
            if (!(x.status === "done" || x.status === "dropped") && x.blockers.some((b) => !b.resolvedAt)) expect(x.status).not.toBe("done");
            expect(x.revision).toBeGreaterThanOrEqual(revs.get(x.id) ?? 1);
            revs.set(x.id, x.revision);
            expect(x.tenantId === CO_A.tenant || x.tenantId === CO_B.tenant).toBe(true);
            // Only people who can work on tasks ever own one.
            if (x.ownerId) expect(st.members.find((m) => m.id === x.ownerId)?.role).not.toBe("auditor");
          }
          // I9: an auditor's write never changes anything (beyond the record of the refused request).
          if (actor === CO_A.auditor && r && s.op.k !== "read" && s.op.k !== "understand") {
            expect(r.status).toBeGreaterThanOrEqual(400);
            const strip = (x: EnterpriseState) => JSON.stringify({ ...x, idempotency: [] });
            expect(strip(st)).toBe(strip(st0));
          }
          // I10: a goal is active exactly when nothing is missing; estimates name only known fields.
          for (const g of st.objectives) {
            expect(g.status === "active").toBe(g.missing.length === 0);
            for (const a of g.assumed ?? []) expect(["owner", "source", "baselinePeriod", "deadline", "target"]).toContain(a.field);
          }
          // I7: an accepted recommendation never comes back.
          if (s.op.k === "read" && s.op.path === "/directive" && r?.status === 200) for (const rec of r.body.recommendations) expect(accepted.has(`${tenant.tenant}|${rec.key}`)).toBe(false);
          // I8: progress is consistent with its own rules.
          if (s.op.k === "read" && s.op.path === "/progress" && r?.status === 200) {
            const p = r.body.me;
            expect(p.xp).toBeGreaterThanOrEqual(0);
            expect(p.level).toBe(levelFor(p.xp).level);
            expect(p.todayXp).toBeLessThanOrEqual(p.xp);
          }
          void open;
        }
      }),
      { numRuns: Number(process.env.INV_RUNS ?? 60) },
    );
    if (process.env.INV_STATS) console.log(JSON.stringify(Object.fromEntries([...STATS].sort())));
  }, 240_000);
});
