import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../src/api-types";
import { levelFor, progress } from "../src/progress";

let seq = 0;
const ev = (actorId: string, action: string, at: string): AuditEvent => ({ id: `a${++seq}`, tenantId: "t", seq, actorId, action, resource: `task/${seq}`, beforeRevision: null, afterRevision: null, correlationId: "c", at, detail: null });
const NOW = "2026-11-26T12:00:00.000Z";
const M = [{ id: "u1", name: "Ana" }, { id: "u2", name: "Ben" }];

describe("progress: XP, levels, streaks and achievements from the audit trail", () => {
  it("levels follow 0, 100, 300, 600 XP", () => {
    expect([0, 99, 100, 299, 300, 600].map((x) => levelFor(x).level)).toEqual([1, 1, 2, 2, 3, 4]);
    expect(levelFor(150)).toEqual({ level: 2, floor: 100, next: 300 });
  });
  it("rewards proof and closed loops; cheap actions are capped per day so they cannot be farmed", () => {
    const audit = [ev("u1", "task.done", NOW), ev("u1", "task.debriefed", NOW), ...Array.from({ length: 20 }, () => ev("u1", "task.noted", NOW)), ev("u1", "task.updated", NOW), ev("system", "task.done", NOW)];
    const p = progress(audit, M, "u1", NOW);
    expect(p.me.xp).toBe(25 + 20 + 5 * 3);
    expect(p.me.todayXp).toBe(p.me.xp);
    expect(p.team.map((t) => t.name)).toEqual(["Ana", "Ben"]);
    expect(p.recent[0]).toMatchObject({ label: "Added context", xp: 3 });
  });
  it("repeating the same action on the same thing earns nothing more", () => {
    const again = (action: string, resource: string, detail: string | null = null) => ({ ...ev("u1", action, NOW), resource, detail });
    const audit = [...Array.from({ length: 20 }, () => again("task.unblocked", "task/a", "legal")), again("task.unblocked", "task/a", "copy"), ...Array.from({ length: 5 }, () => again("task.debriefed", "task/a")), ...Array.from({ length: 20 }, (_, i) => again("task.done", `task/${i}`))];
    expect(progress(audit, M, "u1", NOW).me.xp).toBe(10 * 2 + 20 + 25 * 8);
  });
  it("counts a streak of consecutive active days ending today or yesterday", () => {
    const days = ["2026-11-23", "2026-11-24", "2026-11-25"].map((d) => ev("u1", "task.done", `${d}T09:00:00.000Z`));
    expect(progress(days, M, "u1", NOW).me.streak).toBe(3);
    expect(progress([...days, ev("u1", "task.done", NOW)], M, "u1", NOW).me.streak).toBe(4);
    expect(progress([ev("u1", "task.done", "2026-11-20T09:00:00.000Z")], M, "u1", NOW).me.streak).toBe(0);
  });
  it("earns achievements with progress towards the next", () => {
    const a = progress([ev("u1", "task.done", NOW), ev("u1", "task.debriefed", NOW), ev("u1", "task.debriefed", NOW)], M, "u1", NOW).achievements;
    expect(a.find((x) => x.key === "first-proof")).toMatchObject({ earned: true, at: NOW });
    expect(a.find((x) => x.key === "forecaster")).toMatchObject({ earned: false, progress: 0.4 });
  });
});
