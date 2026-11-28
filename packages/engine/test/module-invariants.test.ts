import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AuditEvent, Member, Task } from "../src/api-types";
import { parseCommand } from "../src/command";
import type { CmdContext } from "../src/command";
import { rankTasks } from "../src/compass";
import { extractContext } from "../src/context";
import { recommend } from "../src/directive";
import type { DirectiveInput } from "../src/directive";
import { understand } from "../src/intake";
import type { IntakeScope } from "../src/intake";
import { levelFor, progress } from "../src/progress";
import { parseSharedContext } from "../src/shared-context";
import { BUSINESS_TEMPLATES } from "../src/templates";
import { vaultProvider } from "../src/vault";

/** Each module on its own, under arbitrary input: the guarantees it makes, checked by fast-check. */

const NOW = "2026-11-25T08:00:00.000Z";
const RUNS = { numRuns: 200 };
const text = fc.oneof(fc.string({ maxLength: 160 }), fc.constantFrom("should we raise prices or not", "mark CMP-1 done: live", "block it waiting on legal", "not sure if we should hire an SDR for $12k this quarter", "trial conversions are dropping", "", "   ", "?", "or or or", "$$$ 99999999k"));

const taskArb = fc.record({
  id: fc.uuid(),
  impact: fc.integer({ min: 1, max: 5 }),
  confidence: fc.double({ min: 0, max: 1, noNaN: true }),
  effortDays: fc.double({ min: 0.1, max: 40, noNaN: true }),
  status: fc.constantFrom("todo", "doing", "blocked", "done", "dropped"),
  due: fc.option(fc.integer({ min: -20, max: 60 }), { nil: null }),
  moat: fc.integer({ min: 0, max: 5 }),
  blocker: fc.boolean(),
  owner: fc.option(fc.constantFrom("lead", "op", "aud"), { nil: null }),
  goal: fc.boolean(),
}).map((x, i = 0): Task => ({
  id: x.id, key: `CMP-${String(i + 1).padStart(4, "0")}`, tenantId: "t", title: `Task ${x.id.slice(0, 6)}`, description: "", status: x.status, ownerId: x.owner, createdBy: "lead", doneWhen: [],
  dueAt: x.due === null ? null : new Date(Date.parse(NOW) + x.due * 86_400_000).toISOString(), goalId: x.goal ? "g" : null, decisionId: null, workId: null, actionId: null,
  impact: x.impact, confidence: x.confidence, effortDays: x.effortDays, moat: x.moat ? { kind: "process", note: "", strength: x.moat } : null,
  blockers: x.blocker ? [{ id: "b", text: "Waiting", createdAt: NOW, resolvedAt: null }] : [], createdAt: NOW, updatedAt: NOW, startedAt: null,
  completedAt: x.status === "done" ? NOW : null, evidenceNote: x.status === "done" ? "proof" : null, debrief: null, ...(x.status === "dropped" ? { dropped: { reason: "r", at: NOW, by: "lead", savedDays: 1 } } : {}), revision: 1,
}));
const tasksArb = fc.uniqueArray(taskArb, { maxLength: 12, selector: (t) => t.id });
const MEMBERS: Member[] = [
  { id: "lead", tenantId: "t", name: "Lee", title: "", role: "lead", department: "" },
  { id: "op", tenantId: "t", name: "Opa", title: "", role: "operator", department: "" },
  { id: "aud", tenantId: "t", name: "Aud", title: "", role: "auditor", department: "" },
];

describe("vault", () => {
  it("round-trips any text, never shows it, and rejects tampering or a wrong key", async () => {
    const v = await vaultProvider(new Uint8Array(32).fill(3))("t");
    const other = await vaultProvider(new Uint8Array(32).fill(4))("t");
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 4, maxLength: 3000 }), fc.nat(), async (plain, flip) => {
        const s = await v.seal(plain);
        expect(await v.open(s)).toBe(plain);
        if (plain.length >= 8) expect(s.ct).not.toContain(plain);
        const bytes = atob(s.ct);
        const i = flip % bytes.length;
        const tampered = btoa(bytes.slice(0, i) + String.fromCharCode(bytes.charCodeAt(i) ^ 1) + bytes.slice(i + 1));
        await expect(v.open({ ...s, ct: tampered })).rejects.toThrow();
        await expect(other.open(s)).rejects.toThrow();
      }),
      { numRuns: 60 },
    );
  });
});

describe("command parser", () => {
  it("never throws, and a command only ever names a task that exists", () => {
    fc.assert(
      fc.property(text, tasksArb, (input, tasks) => {
        const ctx: CmdContext = { now: NOW, meId: "lead", members: MEMBERS, goals: [{ id: "g", name: "Grow revenue" }], pages: [{ id: "today", label: "Today" }], tasks: tasks.map((t) => ({ id: t.id, key: t.key, title: t.title, status: t.status })), currentTaskId: tasks[0]?.id ?? null };
        const r = parseCommand(input, ctx);
        if (r.ok && "taskId" in r.command) expect(tasks.some((t) => t.id === (r.command as { taskId: string }).taskId)).toBe(true);
        if (r.ok && r.command.kind === "assign") expect(MEMBERS.some((m) => m.id === (r.command as { ownerId: string }).ownerId)).toBe(true);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
      }),
      RUNS,
    );
  });
});

describe("intake", () => {
  const tpl = BUSINESS_TEMPLATES[0];
  const scope: IntakeScope = { now: NOW, currency: "USD", goals: [{ id: "g", name: "Grow revenue", metricName: "Recognized revenue", status: "active", pWin: 0.4, direction: "increase", deadline: null }], members: MEMBERS, tasks: [], decisions: [], outcomes: [], playbook: tpl.examples, interventionTargetMajor: tpl.interventionTargetMajor, shared: null };
  it("never throws; clarity in [0,1]; at most three questions; the draft only carries what it read", () => {
    fc.assert(
      fc.property(text, fc.option(fc.integer({ min: 0, max: 10_000_000 }), { nil: undefined }), (input, amount) => {
        const u = understand(input, scope, amount === undefined ? {} : { amountMajor: amount });
        expect(u.clarity).toBeGreaterThanOrEqual(0);
        expect(u.clarity).toBeLessThanOrEqual(1);
        expect(u.questions.length).toBeLessThanOrEqual(3);
        expect(u.draft.options.map((o) => o.name)).toEqual(u.options.map((o) => o.name.slice(0, 120)));
        expect(u.draft.horizonDays).toBeGreaterThanOrEqual(7);
        expect(u.draft.horizonDays).toBeLessThanOrEqual(365);
        if (u.goal) expect(scope.goals.some((g) => g.id === u.goal!.id)).toBe(true);
        expect(understand(input, scope, amount === undefined ? {} : { amountMajor: amount })).toEqual(u);
      }),
      RUNS,
    );
  });
});

describe("context extraction", () => {
  it("never throws, finds only people, tasks and goals that exist", () => {
    fc.assert(
      fc.property(text, (input) => {
        const f = extractContext(input, { now: NOW, members: MEMBERS, tasks: [{ id: "t1", key: "CMP-0001", title: "x" }], goals: [{ id: "g", name: "Grow revenue" }] });
        for (const p of f.people) expect(MEMBERS.some((m) => m.id === p.id)).toBe(true);
        for (const t of f.tasks) expect(t.id).toBe("t1");
        for (const a of f.amounts) expect(Number.isFinite(a.value)).toBe(true);
      }),
      RUNS,
    );
  });
});

describe("progress", () => {
  const ACTIONS = ["task.done", "task.debriefed", "task.unblocked", "task.created", "task.noted", "approval.approve", "outcome.verified", "import.committed", "task.updated"];
  const ev = fc.record({ action: fc.constantFrom(...ACTIONS), resource: fc.constantFrom("task/a", "task/b", "task/c", "decision/d"), detail: fc.constantFrom(null, "x", "y"), day: fc.integer({ min: 0, max: 6 }), actor: fc.constantFrom("u1", "u2", "system") });
  it("XP never decreases as the trail grows, levels follow XP, and repeating the same action adds nothing", () => {
    fc.assert(
      fc.property(fc.array(ev, { maxLength: 60 }), (evs) => {
        const audit: AuditEvent[] = evs.map((e, i) => ({ id: `a${i}`, tenantId: "t", seq: i + 1, actorId: e.actor, action: e.action, resource: e.resource, beforeRevision: null, afterRevision: null, correlationId: "c", at: `2026-11-${String(20 + e.day).padStart(2, "0")}T09:00:00.000Z`, detail: e.detail }));
        let prev = 0;
        for (let n = 0; n <= audit.length; n += 7) {
          const p = progress(audit.slice(0, n), [{ id: "u1", name: "A" }], "u1", NOW).me;
          expect(p.xp).toBeGreaterThanOrEqual(prev);
          expect(p.level).toBe(levelFor(p.xp).level);
          prev = p.xp;
        }
        const once = progress(audit, [{ id: "u1", name: "A" }], "u1", NOW).me.xp;
        const twice = progress([...audit, ...audit.map((a) => ({ ...a, seq: a.seq + 1000 }))], [{ id: "u1", name: "A" }], "u1", NOW).me.xp;
        const repeatable = new Set(["task.created", "task.noted", "import.committed"]); // capped per day, not once per thing
        if (!audit.some((a) => repeatable.has(a.action))) expect(twice).toBe(once);
      }),
      RUNS,
    );
  });
});

describe("recommendations", () => {
  it("are deterministic, never target closed work, never assign to an auditor", () => {
    fc.assert(
      fc.property(tasksArb, fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }), (tasks, pWin) => {
        const input: DirectiveInput = { now: NOW, tasks, goals: [{ id: "g", name: "Grow", ownerId: "lead", status: "active", missing: [], pWin, liveDecisions: 0 }], members: MEMBERS, weakest: "execution", playbook: BUSINESS_TEMPLATES[0].examples, interventionTargetMajor: 10_000, calibrationBias: null, log: [], decisionTitles: [] };
        const recs = recommend(input);
        expect(recommend(input)).toEqual(recs);
        for (const r of recs) {
          if (r.ownerId) expect(r.ownerId).not.toBe("aud");
          if (r.taskId && r.action !== "open") expect(["done", "dropped"]).not.toContain(tasks.find((t) => t.id === r.taskId)!.status);
          expect(Number.isFinite(r.score)).toBe(true);
        }
        expect(new Set(recs.map((r) => r.key)).size).toBe(recs.length);
      }),
      RUNS,
    );
  });
});

describe("Compass ranking", () => {
  it("is the same whatever order tasks arrive in; closed work leaves; blocked work sinks", () => {
    fc.assert(
      fc.property(tasksArb, fc.integer(), (tasks, seed) => {
        const shuffled = [...tasks].sort((a, b) => ((a.id.charCodeAt(0) * seed) % 7) - ((b.id.charCodeAt(0) * seed) % 7));
        const r = rankTasks(tasks, NOW).map((x) => x.task.id);
        expect(rankTasks(shuffled, NOW).map((x) => x.task.id)).toEqual(r);
        const ranked = rankTasks(tasks, NOW);
        for (const x of ranked) expect(["done", "dropped"]).not.toContain(x.task.status);
        const blocked = (t: Task) => t.status === "blocked" || t.blockers.some((b) => !b.resolvedAt);
        const firstBlocked = ranked.findIndex((x) => blocked(x.task));
        if (firstBlocked >= 0) for (const x of ranked.slice(firstBlocked)) expect(blocked(x.task)).toBe(true);
        expect(ranked.length).toBe(tasks.filter((t) => t.status !== "done" && t.status !== "dropped").length);
      }),
      { numRuns: 80 },
    );
  });
});

describe("shared context parsing", () => {
  it("survives any JSON, keeps no control characters, and only http(s) links", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        let c;
        try {
          c = parseSharedContext(raw, "p");
        } catch (e) {
          expect((e as Error).message.length).toBeGreaterThan(5);
          return;
        }
        // eslint-disable-next-line no-control-regex
        expect(JSON.stringify(c)).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f]/);
        for (const s of c.sources) if (s.url) expect(/^https?:\/\//.test(s.url)).toBe(true);
      }),
      RUNS,
    );
  });
});
