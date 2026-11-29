import { describe, expect, test } from "bun:test";
import { parseSchedule, syncSchedule } from "../src/schedule";
import { newVault } from "./helpers";

const item = (over: Record<string, unknown> = {}) => ({ id: "task_1", key: "CMP-0042", title: "Call Acme", at: "2026-12-02T14:30", tz: "Asia/Singapore", remindBefore: 30, status: "todo", goal: "Win Acme", doneWhen: ["Call logged"], ...over });
const NOW = "2026-11-29T10:00:00.000Z";

describe("OS schedule in the vault", () => {
  test("validation names the problem", () => {
    expect(() => parseSchedule({})).toThrow("Send {tasks");
    expect(() => parseSchedule({ tasks: [item({ at: "2026-12-02 14:30" })] })).toThrow("tasks[0]: at must be");
    expect(() => parseSchedule({ tasks: [item({ tz: "Nowhere/City" })] })).toThrow("tz must be");
    expect(() => parseSchedule({ tasks: [item(), item()] })).toThrow("duplicate id");
    expect(() => parseSchedule({ tasks: [item({ at: null })] })).toThrow("needs at, or a running timer");
    expect(parseSchedule({ tasks: [item({ at: null, timer: { runningSince: "2026-12-02T06:00:00Z", elapsedMinutes: 5 } })] })[0].timer).toEqual({ runningSince: "2026-12-02T06:00:00.000Z", elapsedMinutes: 5 });
    expect(parseSchedule({ tasks: [item({ title: "a\u0007b" })] })[0].title).toBe("a b");
  });

  test("idempotent: the same window twice appends nothing; records are sealed self-authored tasks", async () => {
    const { vault } = await newVault();
    const r1 = await syncSchedule(vault, parseSchedule({ tasks: [item()] }), NOW);
    expect(r1).toEqual({ upserted: 1, deleted: 0, unchanged: 0 });
    const head = (await vault.verify()).length;
    expect(await syncSchedule(vault, parseSchedule({ tasks: [item()] }), NOW)).toEqual({ upserted: 0, deleted: 0, unchanged: 1 });
    expect((await vault.verify()).length).toBe(head);
    const [rec] = await vault.records({ kind: "task" });
    expect(rec).toMatchObject({ recordId: "os:task:task_1", source: "os", authorClass: "self", trust: "verified", occurredAt: "2026-12-02T06:30:00.000Z", title: "Call Acme" });
    expect(rec.data).toMatchObject({ at: "2026-12-02T14:30", tz: "Asia/Singapore", remindBefore: 30 });
  });

  test("finished and vanished tasks become deletions; changing back and re-adding are real changes", async () => {
    const { vault } = await newVault();
    await syncSchedule(vault, parseSchedule({ tasks: [item(), item({ id: "task_2", key: "CMP-0043" })] }), NOW);
    expect(await syncSchedule(vault, parseSchedule({ tasks: [item({ status: "done" })] }), NOW)).toEqual({ upserted: 0, deleted: 2, unchanged: 0 });
    expect(await vault.records({ kind: "task" })).toHaveLength(0);
    // Deleting again is a no-op.
    expect(await syncSchedule(vault, parseSchedule({ tasks: [] }), NOW)).toEqual({ upserted: 0, deleted: 0, unchanged: 0 });
    // Re-added with the very same content: it comes back (not mistaken for a replay).
    expect((await syncSchedule(vault, parseSchedule({ tasks: [item()] }), NOW)).upserted).toBe(1);
    expect(await vault.records({ kind: "task" })).toHaveLength(1);
    // A → B → A: the last state wins.
    await syncSchedule(vault, parseSchedule({ tasks: [item({ at: "2026-12-02T16:00" })] }), NOW);
    await syncSchedule(vault, parseSchedule({ tasks: [item()] }), NOW);
    expect((await vault.record("os:task:task_1"))!.data.at).toBe("2026-12-02T14:30");
    expect((await vault.verify()).ok).toBe(true);
    // The projection rebuilt from the log agrees.
    await vault.rebuild();
    expect((await vault.record("os:task:task_1"))!.data.at).toBe("2026-12-02T14:30");
  });
});
