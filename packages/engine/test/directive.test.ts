import { describe, expect, it } from "vitest";
import type { Member, Task } from "../src/api-types";
import { acceptance, goalWeight, primeDirective, recommend } from "../src/directive";
import type { DirectiveInput } from "../src/directive";
import { rankTasks } from "../src/compass";
import { BUSINESS_TEMPLATES } from "../src/templates";

const NOW = "2026-11-25T08:00:00.000Z";
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.parse(NOW) - d * DAY).toISOString();
const task = (over: Partial<Task>): Task => ({
  id: over.id ?? "t", key: "CMP-0001", tenantId: "x", title: over.id ?? "t", description: "", status: "todo", ownerId: null, createdBy: "lead", doneWhen: [], dueAt: null, goalId: null, decisionId: null, workId: null, actionId: null,
  impact: 3, confidence: 0.5, effortDays: 2, moat: null, blockers: [], createdAt: NOW, updatedAt: NOW, startedAt: null, completedAt: null, evidenceNote: null, debrief: null, revision: 1, ...over,
});
const m = (id: string, role: Member["role"]): Member => ({ id, tenantId: "x", name: id.toUpperCase(), title: "", role, department: "" });
const MEMBERS = [m("lead", "lead"), m("op", "operator"), m("op2", "operator"), m("aud", "auditor")];
const tpl = BUSINESS_TEMPLATES[0];
const input = (over: Partial<DirectiveInput> = {}): DirectiveInput => ({
  now: NOW, tasks: [], goals: [{ id: "g", name: "Grow revenue", ownerId: "lead", status: "active", missing: [], pWin: 0.3, liveDecisions: 0 }], members: MEMBERS, weakest: "execution",
  playbook: tpl.examples, interventionTargetMajor: tpl.interventionTargetMajor, calibrationBias: null, log: [], decisionTitles: [], ...over,
});
const kinds = (i: DirectiveInput) => recommend(i).map((r) => r.kind);

describe("prime directive: recommendations", () => {
  it("a goal at risk with no work gets a decision to compare options and playbook pilots, owned by the least-loaded person", () => {
    const recs = recommend(input());
    expect(recs.map((r) => r.kind)).toEqual(expect.arrayContaining(["decide", "pilot", "pilot"]));
    const decide = recs.find((r) => r.kind === "decide")!;
    expect(decide.ownerId).toBe("lead");
    expect(decide.why).toContain("30% chance");
    expect(recs.every((r) => r.ownerId !== "aud")).toBe(true);
    expect(recs.filter((r) => r.kind === "pilot").every((r) => r.goalId === "g" && r.moat !== null)).toBe(true);
  });
  it("a goal that is on track, or already covered by enough work, gets nothing new", () => {
    expect(kinds(input({ goals: [{ ...input().goals[0], pWin: 0.9 }] }))).toEqual([]);
    const covered = Array.from({ length: 5 }, (_, i) => task({ id: `c${i}`, goalId: "g", ownerId: "op", impact: 5, confidence: 0.8, effortDays: 1 }));
    expect(kinds(input({ tasks: covered }))).not.toContain("pilot");
  });
  it("does not suggest a playbook item the company has already tried as a decision or task", () => {
    const r = recommend(input({ decisionTitles: [tpl.examples[0].name], tasks: [task({ id: "x", title: `Pilot: ${tpl.examples[1].name}`, ownerId: "op", goalId: "g" })] }));
    const pilots = r.filter((x) => x.kind === "pilot").map((x) => x.title);
    expect(pilots).toEqual([`Pilot: ${tpl.examples[2].name}`]);
  });
  it("once the playbook is used up and decisions are already running, it asks for the next option instead", () => {
    const r = recommend(input({ goals: [{ ...input().goals[0], liveDecisions: 2 }], decisionTitles: tpl.examples.map((e) => e.name) }));
    expect(r.map((x) => x.key)).toEqual(["decide.g.next"]);
  });
  it("draft goals come first as a setup task", () => {
    const r = recommend(input({ goals: [{ id: "g", name: "Grow revenue", ownerId: null, status: "draft", missing: ["a target date"], pWin: null, liveDecisions: 0 }] }));
    expect(r.map((x) => x.kind)).toEqual(["setup"]);
    expect(r[0].why).toContain("a target date");
  });
  it("assigns unowned work to the person with the lightest load", () => {
    const tasks = [task({ id: "busy", ownerId: "op", effortDays: 6 }), task({ id: "loose" })];
    const a = recommend(input({ tasks, goals: [] })).find((r) => r.kind === "assign")!;
    expect(a.taskId).toBe("loose");
    expect(a.ownerId).not.toBe("op");
  });
  it("rebalances an overloaded person's lowest-ranked unstarted task", () => {
    const tasks = [task({ id: "big", ownerId: "op", effortDays: 8, impact: 5 }), task({ id: "small", ownerId: "op", effortDays: 4, impact: 1 })];
    const r = recommend(input({ tasks, goals: [] })).find((x) => x.kind === "rebalance")!;
    expect(r.taskId).toBe("small");
    expect(["lead", "op2"]).toContain(r.ownerId);
  });
  it("escalates a blocker older than two days to someone other than the task owner", () => {
    const tasks = [task({ id: "stuck", ownerId: "op", status: "blocked", blockers: [{ id: "b1", text: "Waiting on legal", createdAt: ago(3), resolvedAt: null }] })];
    const r = recommend(input({ tasks, goals: [] })).find((x) => x.kind === "unblock")!;
    expect(r.title).toContain("Waiting on legal");
    expect(r.ownerId).not.toBe("op");
  });
  it("cuts cost: stale or low-value work that moves no goal is proposed for dropping", () => {
    const tasks = [task({ id: "old", ownerId: "op", createdAt: ago(40) }), task({ id: "poor", ownerId: "op", impact: 1, effortDays: 6 }), task({ id: "goal", ownerId: "op", impact: 1, effortDays: 6, goalId: "g", createdAt: ago(40) })];
    const drops = recommend(input({ tasks, goals: [] })).filter((x) => x.kind === "drop").map((x) => x.taskId);
    expect(drops.sort()).toEqual(["old", "poor"]);
  });
  it("asks for a debrief on finished work, the data the learning loop runs on", () => {
    const r = recommend(input({ tasks: [task({ id: "fin", ownerId: "op", status: "done", completedAt: NOW, evidenceNote: "x" })], goals: [] }));
    expect(r.map((x) => x.kind)).toEqual(["debrief"]);
  });
  it("learns from the company: dismissed items stay hidden for 30 days, and kinds that get dismissed sink", () => {
    const base = input();
    const decide = recommend(base).find((r) => r.kind === "decide")!;
    const dismissed = { tenantId: "x", key: decide.key, kind: "decide" as const, verdict: "dismissed" as const, at: ago(1), by: "lead" };
    expect(recommend({ ...base, log: [dismissed] }).some((r) => r.key === decide.key)).toBe(false);
    expect(recommend({ ...base, log: [{ ...dismissed, at: ago(31) }] }).some((r) => r.key === decide.key)).toBe(true);
    expect(acceptance([], "pilot")).toBe(1);
    expect(acceptance([{ ...dismissed, kind: "pilot" }, { ...dismissed, kind: "pilot" }], "pilot")).toBe(0.5);
  });
  it("corrects pilot impact by the company's own forecast bias", () => {
    const plain = recommend(input()).find((r) => r.kind === "pilot")!;
    const humbled = recommend(input({ calibrationBias: -2 })).find((r) => r.key === plain.key)!;
    expect(humbled.impact).toBe(Math.max(1, plain.impact - 2));
  });
  it("is deterministic", () => {
    expect(recommend(input())).toEqual(recommend(input()));
  });
});

describe("prime directive: one thing to do next", () => {
  it("is your best open task, weighted towards goals at risk", () => {
    const tasks = [task({ id: "safe", ownerId: "op", goalId: "ok", impact: 4 }), task({ id: "risky", ownerId: "op", goalId: "g", impact: 3 })];
    const i = input({ tasks, goals: [...input().goals, { id: "ok", name: "Fine", ownerId: "lead", status: "active", missing: [], pWin: 0.95, liveDecisions: 1 }] });
    const p = primeDirective("op", i, recommend(i));
    expect(p).toMatchObject({ kind: "task", taskId: "risky" });
    expect(p && p.kind === "task" && p.why).toContain("Goal at risk: Grow revenue");
  });
  it("falls back to the best recommendation meant for you, or nothing", () => {
    const i = input();
    expect(primeDirective("lead", i, recommend(i))).toMatchObject({ kind: "recommendation" });
    expect(primeDirective("aud", i, recommend(i))).toBeNull();
  });
  it("goal weight runs from 1 (sure win) to 2 (sure miss)", () => {
    expect(goalWeight(1)).toBe(1);
    expect(goalWeight(0)).toBe(2);
    expect(goalWeight(null)).toBe(1.25);
    expect(rankTasks([task({ id: "a", status: "dropped" })], NOW)).toEqual([]);
  });
});
