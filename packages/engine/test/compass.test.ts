import { describe, expect, it } from "vitest";
import type { Task } from "../src/api-types";
import { rankTasks, taskCalibration } from "../src/compass";

const NOW = "2026-11-25T08:00:00.000Z";
const task = (over: Partial<Task>): Task => ({
  id: over.id ?? "t", key: "CMP-0001", tenantId: "x", title: "t", description: "", status: "todo", ownerId: null, createdBy: "u", doneWhen: [], dueAt: null, goalId: null, decisionId: null, workId: null, actionId: null,
  impact: 3, confidence: 0.5, effortDays: 2, moat: null, blockers: [], createdAt: NOW, updatedAt: NOW, startedAt: null, completedAt: null, evidenceNote: null, debrief: null, revision: 1, ...over,
});

describe("Compass ranking", () => {
  it("ranks by Compass's value model: more impact and a lasting advantage rise, more effort sinks", () => {
    const r = rankTasks([task({ id: "a", impact: 2 }), task({ id: "b", impact: 5 }), task({ id: "c", impact: 5, moat: { kind: "integration", note: "", strength: 4 } }), task({ id: "slow", impact: 5, effortDays: 20 })], NOW);
    // Cost of delay ÷ effort (WSJF): a 20-day task waits behind small ones even at high impact.
    expect(r.map((x) => x.task.id)).toEqual(["c", "b", "a", "slow"]);
    expect(r[0].score).toBeGreaterThan(r[1].score);
    expect(r[0].compass).toMatchObject({ pFirst: expect.any(Number), rankLo: expect.any(Number) });
  });
  it("is deterministic, and learns from debriefs like Compass: overestimated impact is corrected", () => {
    const items = [task({ id: "x", impact: 4 }), task({ id: "y", impact: 3, effortDays: 1 })];
    expect(rankTasks(items, NOW)).toEqual(rankTasks(items, NOW));
    const humbling = Array.from({ length: 6 }, (_, i) => task({ id: `d${i}`, status: "done", impact: 5, debrief: { actualImpact: 1, lesson: "", assetLeft: null, at: NOW, by: "u" } }));
    const before = rankTasks(items, NOW).find((r) => r.task.id === "x")!.score;
    const after = rankTasks([...items, ...humbling], NOW).find((r) => r.task.id === "x")!.score;
    expect(after).toBeLessThan(before);
  });
  it("explains each rank in plain words", () => {
    const [x] = rankTasks([task({ impact: 5, effortDays: 0.5, moat: { kind: "decision_data", note: "", strength: 3 }, dueAt: "2026-11-27T00:00:00.000Z" })], NOW);
    expect(x.reasons).toEqual(expect.arrayContaining(["High impact", "Quick win", "Builds a lasting advantage", "Due in 2 days"]));
  });
  it("overdue work rises; blocked work sinks and says why; done work leaves the list", () => {
    const r = rankTasks([task({ id: "late", dueAt: "2026-11-20T00:00:00.000Z" }), task({ id: "plain" }), task({ id: "stuck", status: "blocked", blockers: [{ id: "b", text: "Waiting on legal", createdAt: NOW, resolvedAt: null }] }), task({ id: "done", status: "done" })], NOW);
    expect(r.map((x) => x.task.id)).toEqual(["late", "plain", "stuck"]);
    expect(r[0].reasons).toContain("Overdue");
    expect(r[2].reasons).toContain("Blocked: Waiting on legal");
  });
  it("calibration compares predicted with actual impact on debriefed tasks", () => {
    const at = NOW;
    const c = taskCalibration([task({ impact: 4, debrief: { actualImpact: 2, lesson: "", assetLeft: null, at, by: "u" } }), task({ impact: 3, debrief: { actualImpact: 4, lesson: "", assetLeft: null, at, by: "u" } }), task({ impact: 5 })]);
    expect(c).toEqual({ n: 2, meanAbsError: 1.5, bias: -0.5 });
    expect(taskCalibration([])).toEqual({ n: 0, meanAbsError: null, bias: null });
  });
});
