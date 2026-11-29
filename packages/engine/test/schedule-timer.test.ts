/* eslint-disable @typescript-eslint/no-explicit-any -- API bodies are inspected structurally */
import { beforeEach, describe, expect, it } from "vitest";
import { EnterpriseApi } from "../src/api";
import type { AuditEvent, EnterpriseState, Task } from "../src/api-types";
import { rankTasks } from "../src/compass";
import { progress } from "../src/progress";
import { formatSchedule, formatTimeOfDay, parseSchedule, scheduledInstant, toLocalAt } from "../src/schedule";
import { effortCalibration, onEstimate, pace, timerState, timerStep } from "../src/timer";
import { runTool, type AgentPort } from "../src/agent/tools";
import { CO_A, seedState } from "./fixture-seed";

let clock = Date.parse("2026-12-02T01:00:00.000Z");
const now = () => new Date(clock).toISOString();
const MIN = 60_000;
let state: EnterpriseState;
let api: EnterpriseApi;

async function call(method: "GET" | "POST", path: string, body?: unknown, actor: string = CO_A.lead) {
  const r = await api.handle(actor, { method, path: `/v1/workspaces/${CO_A.ws}${path}`, ...(body === undefined ? {} : { body }), ...(method !== "GET" ? { idempotencyKey: `k-${Math.random()}` } : {}) });
  return { status: r.status, body: r.body as any };
}
const newTask = async (extra: Record<string, unknown> = {}) => (await call("POST", "/tasks", { title: "Call Acme", ...extra })).body.task;
const taskOf = (id: string) => state.tasks!.find((t) => t.id === id)!;

beforeEach(() => {
  clock = Date.parse("2026-12-02T01:00:00.000Z");
  state = seedState(now());
  api = new EnterpriseApi(state, { now });
});

describe("scheduled time of day", () => {
  it("is stored as the local time and zone the person chose; validated on create and update", async () => {
    const t = await newTask({ scheduledAt: { at: "2026-12-02T14:30", tz: "Asia/Singapore" } });
    expect(t.scheduledAt).toEqual({ at: "2026-12-02T14:30", tz: "Asia/Singapore" });
    expect(t.remindBefore).toBe(30);
    expect(formatSchedule(t.scheduledAt)).toMatch(/^Wed,? 2 Dec, 14:30 \(Singapore\)$/);
    for (const bad of [{ at: "2026-12-02 14:30", tz: "Asia/Singapore" }, { at: "2026-02-30T10:00", tz: "UTC" }, { at: "2026-12-02T14:30", tz: "Mars/Base" }, "2026-12-02T14:30"]) {
      const r = await call("POST", "/tasks", { title: "x", scheduledAt: bad });
      expect(r.status).toBe(400);
      expect(r.body.error.message).toMatch(/scheduledAt/);
    }
    const u = await call("POST", `/tasks/${t.id}`, { scheduledAt: { at: "2026-12-03T09:00", tz: "America/New_York" }, remindBefore: 15 });
    expect(u.body.task).toMatchObject({ scheduledAt: { at: "2026-12-03T09:00", tz: "America/New_York" }, remindBefore: 15 });
    expect((await call("POST", `/tasks/${t.id}`, { remindBefore: -1 })).status).toBe(400);
    expect((await call("POST", `/tasks/${t.id}`, { scheduledAt: null })).body.task.scheduledAt).toBeNull();
  });

  it("older workspaces (no schedule, no timer fields) keep working, and dueAt is untouched", async () => {
    const t = await newTask({ dueAt: "2026-12-10" });
    delete (taskOf(t.id) as Partial<Task>).scheduledAt;
    const list = (await call("GET", "/tasks")).body.tasks;
    expect(list.find((x: any) => x.id === t.id)).toMatchObject({ dueAt: "2026-12-10T00:00:00.000Z" });
    expect(list.find((x: any) => x.id === t.id).scheduledAt).toBeUndefined();
  });

  it("instants across DST zones, and back to local time", () => {
    expect(new Date(scheduledInstant({ at: "2026-03-29T02:30", tz: "Europe/Berlin" })).toISOString()).toBe("2026-03-29T01:30:00.000Z");
    expect(new Date(scheduledInstant({ at: "2026-10-25T02:30", tz: "Europe/Berlin" })).toISOString()).toBe("2026-10-25T00:30:00.000Z");
    expect(new Date(scheduledInstant({ at: "2026-03-08T09:00", tz: "America/New_York" })).toISOString()).toBe("2026-03-08T13:00:00.000Z");
    expect(new Date(scheduledInstant({ at: "2026-03-07T09:00", tz: "America/New_York" })).toISOString()).toBe("2026-03-07T14:00:00.000Z");
    expect(toLocalAt(Date.parse("2026-12-02T06:30:00Z"), "Asia/Singapore")).toBe("2026-12-02T14:30");
    expect(parseSchedule(null)).toEqual({ ok: true, value: null });
  });
});

describe("task timers", () => {
  it("start, pause, resume, stop: elapsed is derived from the log, so a reload reads the same", async () => {
    const t = await newTask({ estimateMinutes: 45 });
    expect((await call("POST", `/tasks/${t.id}/timer`, { action: "pause" })).status).toBe(409);
    expect((await call("POST", `/tasks/${t.id}/timer`, { action: "start" })).body.task.status).toBe("doing");
    expect((await call("POST", `/tasks/${t.id}/timer`, { action: "start" })).status).toBe(409);
    clock += 20 * MIN;
    await call("POST", `/tasks/${t.id}/timer`, { action: "pause" });
    clock += 60 * MIN; // a break: not counted
    await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
    clock += 10 * MIN;
    // A reload: a fresh engine over the saved state.
    const reloaded = new EnterpriseApi(JSON.parse(JSON.stringify(state)), { now });
    const again = (await reloaded.handle(CO_A.lead, { method: "GET", path: `/v1/workspaces/${CO_A.ws}/tasks` })).body as any;
    const st = timerState(again.tasks.find((x: any) => x.id === t.id).timeLog, clock);
    expect(st).toMatchObject({ running: true, elapsedMinutes: 30, loggedMinutes: 20 });
    await call("POST", `/tasks/${t.id}/timer`, { action: "stop" });
    expect(timerState(taskOf(t.id).timeLog, clock + 99 * MIN)).toMatchObject({ running: false, elapsedMinutes: 30, stopped: true });
    expect((await call("POST", `/tasks/${t.id}/timer`, { action: "stop" })).status).toBe(409);
  });

  it("one running timer per person: starting another pauses the first", async () => {
    const a = await newTask();
    const b = await newTask({ title: "Write memo" });
    await call("POST", `/tasks/${a.id}/timer`, { action: "start" });
    clock += 5 * MIN;
    await call("POST", `/tasks/${b.id}/timer`, { action: "start" });
    expect(timerState(taskOf(a.id).timeLog, clock).running).toBe(false);
    expect(timerState(taskOf(b.id).timeLog, clock).running).toBe(true);
    // Someone else may run their own timer at the same time.
    const c = await newTask({ title: "Ops check" });
    expect((await call("POST", `/tasks/${c.id}/timer`, { action: "start" }, CO_A.operator)).status).toBe(200);
    expect(timerState(taskOf(b.id).timeLog, clock).running).toBe(true);
  });

  it("estimates lock once the timer starts", async () => {
    const t = await newTask();
    expect((await call("POST", `/tasks/${t.id}`, { estimateMinutes: 30 })).body.task.estimateMinutes).toBe(30);
    await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
    const r = await call("POST", `/tasks/${t.id}`, { estimateMinutes: 60 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("estimate_locked");
  });

  it("expected finish as a time of day in the person's zone; over-by once past the estimate", () => {
    const log = timerStep([], "start", "u", "2026-12-02T06:00:00.000Z");
    const at = Date.parse("2026-12-02T06:20:00.000Z");
    const p = pace(timerState(log, at), 45, at);
    expect(new Date(p.finishAt!).toISOString()).toBe("2026-12-02T06:45:00.000Z");
    expect(formatTimeOfDay(p.finishAt!, "Asia/Singapore")).toBe("14:45");
    expect(formatTimeOfDay(p.finishAt!, "Europe/Berlin")).toBe("07:45");
    expect(formatTimeOfDay(p.finishAt!, "America/New_York")).toBe("01:45");
    const late = Date.parse("2026-12-02T06:57:00.000Z");
    expect(pace(timerState(log, late), 45, late)).toMatchObject({ finishAt: null, overBy: 12 });
  });
});

describe("rewards: accuracy, not speed", () => {
  async function timed(estimate: number | null, minutes: number, { estimateAfterStart = false } = {}) {
    const t = await newTask(estimate && !estimateAfterStart ? { estimateMinutes: estimate } : {});
    await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
    if (estimateAfterStart) taskOf(t.id).estimateMinutes = estimate; // forced past the API's lock: must still not pay
    clock += minutes * MIN;
    expect((await call("POST", `/tasks/${t.id}/done`, { evidenceNote: "Logged in CRM" })).status).toBe(200);
    return taskOf(t.id);
  }

  it("on estimate within ±25% of a pre-start estimate, both ways; padding and rushing do not pay", async () => {
    expect(onEstimate(await timed(40, 48), clock)).toBe(true);
    expect(onEstimate(await timed(40, 31), clock)).toBe(true);
    expect(onEstimate(await timed(40, 51), clock)).toBe(false); // over
    expect(onEstimate(await timed(120, 40), clock)).toBe(false); // padded
    expect(onEstimate(await timed(null, 40), clock)).toBe(false);
    expect(onEstimate(await timed(40, 40, { estimateAfterStart: true }), clock)).toBe(false);
    expect(state.audit.filter((e) => e.action === "task.on_estimate")).toHaveLength(2);
    expect(progress(state.audit, [{ id: CO_A.lead, name: "Lead" }], CO_A.lead, now()).achievements.find((a) => a.key === "calibrated")).toMatchObject({ earned: false, progress: 0.4 });
  });

  it("focus sessions: 25+ uninterrupted minutes, capped per day, nothing for dropped work; Calibrated and Deep work", () => {
    const ev = (action: string, resource: string, detail: string | null, at = "2026-12-02T10:00:00.000Z", seq = Math.random()): AuditEvent => ({ id: `a${seq}`, tenantId: "t", seq, actorId: "u1", action, resource, beforeRevision: null, afterRevision: null, correlationId: "c", at, detail });
    let n = 0;
    const s = (action: string, resource: string, detail: string | null) => ev(action, resource, detail, "2026-12-02T10:00:00.000Z", ++n);
    const audit = [
      ...Array.from({ length: 6 }, (_, i) => s("focus.session", `task/t${i}`, `since-${i}`)),
      s("focus.session", "task/dropme", "since-x"),
      s("task.dropped", "task/dropme", "no longer needed"),
      ...Array.from({ length: 5 }, (_, i) => s("task.on_estimate", `task/e${i}`, "30")),
      s("focus.logged", "task/a", "50"),
      s("focus.logged", "task/b", "45"),
      s("focus.logged", "task/dropme", "200"),
    ];
    const p = progress(audit, [{ id: "u1", name: "Ana" }], "u1", "2026-12-02T12:00:00.000Z");
    expect(p.me.xp).toBe(4 * 5 + 5 * 15 + 5); // capped focus, on-estimate, and the drop itself
    expect(p.achievements.find((a) => a.key === "calibrated")).toMatchObject({ earned: true });
    expect(p.achievements.find((a) => a.key === "deep-work")).toMatchObject({ earned: true, progress: 1 });
    const shallow = progress(audit.filter((e) => !(e.action === "focus.logged" && e.resource === "task/b")), [{ id: "u1", name: "Ana" }], "u1", "2026-12-02T12:00:00.000Z");
    expect(shallow.achievements.find((a) => a.key === "deep-work")).toMatchObject({ earned: false });
  });

  it("the engine logs a focus session only after 25 uninterrupted minutes", async () => {
    const t = await newTask();
    await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
    clock += 24 * MIN;
    await call("POST", `/tasks/${t.id}/timer`, { action: "pause" });
    await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
    clock += 26 * MIN;
    await call("POST", `/tasks/${t.id}/timer`, { action: "stop" });
    expect(state.audit.filter((e) => e.action === "focus.logged").map((e) => e.detail)).toEqual(["24", "26"]);
    expect(state.audit.filter((e) => e.action === "focus.session")).toHaveLength(1);
  });
});

describe("effort calibration feeds Compass", () => {
  it("actual ÷ estimate, shrunk with few observations; ranking uses it", async () => {
    for (let i = 0; i < 4; i++) await (async () => {
      const t = await newTask({ title: `Job ${i}`, estimateMinutes: 30 });
      await call("POST", `/tasks/${t.id}/timer`, { action: "start" });
      clock += 60 * MIN;
      await call("POST", `/tasks/${t.id}/done`, { evidenceNote: "done" });
    })();
    const cal = effortCalibration(state.tasks!, clock);
    expect(cal.n).toBe(4);
    expect(cal.ratio).toBeCloseTo(2, 5);
    expect(cal.factor).toBeCloseTo(Math.exp((4 / 7) * Math.log(2)), 5);
    expect(effortCalibration([], clock)).toEqual({ n: 0, ratio: null, factor: 1 });
    const r = await call("GET", "/tasks");
    expect(r.body.calibration.effort).toMatchObject({ n: 4 });
    // Deterministic ranking still works with the factor applied.
    await newTask({ title: "Still open" });
    expect(rankTasks(state.tasks!.filter((t) => t.tenantId === CO_A.tenant), now()).length).toBeGreaterThan(0);
  });
});

describe("agent: scheduled times and timers", () => {
  const port = (tz = "Asia/Singapore"): AgentPort => ({
    async call(method, path, body) {
      const r = await call(method as "GET" | "POST", path, body);
      if (r.status >= 400) throw new Error(r.body?.error?.message ?? `status ${r.status}`);
      return r.body;
    },
    nav: { go: () => undefined, openTask: () => undefined, openDecision: () => undefined, think: () => undefined },
    now,
    timeZone: () => tz,
  });

  it("reads scheduledAt in the person's zone and never accepts a vague time", async () => {
    const r = await runTool("create_task", { title: "Board prep", scheduledAt: "2026-12-03T09:15", estimateMinutes: 50 }, port("Europe/Berlin"));
    expect(r.ok).toBe(true);
    const t = JSON.parse(r.content).task;
    expect(t.scheduled).toMatch(/^Thu,? 3 Dec, 09:15 \(Berlin\)$/);
    expect(taskOf(t.id)).toMatchObject({ scheduledAt: { at: "2026-12-03T09:15", tz: "Europe/Berlin" }, remindBefore: 30, estimateMinutes: 50 });
    const vague = await runTool("create_task", { title: "x", scheduledAt: "tomorrow afternoon" }, port());
    expect(vague.ok).toBe(false);
    expect(vague.content).toMatch(/YYYY-MM-DDTHH:MM/);
    const u = await runTool("update_task", { taskId: t.id, scheduledAt: "2026-12-03T10:00" }, port("America/New_York"));
    expect(JSON.parse(u.content).task.scheduledAt).toBe("2026-12-03T10:00");
    expect(taskOf(t.id).scheduledAt).toEqual({ at: "2026-12-03T10:00", tz: "America/New_York" });
    await runTool("update_task", { taskId: t.id, scheduledAt: null }, port());
    expect(taskOf(t.id).scheduledAt).toBeNull();
    // Without a scheduledAt, nothing is scheduled.
    const plain = JSON.parse((await runTool("create_task", { title: "No time given" }, port())).content).task;
    expect(taskOf(plain.id).scheduledAt).toBeUndefined();
  });

  it("start_timer, pause_timer, stop_timer act on the real engine", async () => {
    const t = await newTask({ estimateMinutes: 30 });
    expect((await runTool("start_timer", { taskId: t.key }, port())).summary).toMatch(/^Started the timer on CMP-\d{4}/);
    clock += 12 * MIN;
    const p = await runTool("pause_timer", { taskId: t.id }, port());
    expect(p.summary).toMatch(/Paused the timer on .* · 12 min$/);
    expect(JSON.parse(p.content).task.timer).toEqual({ running: false, minutes: 12, estimateMinutes: 30 });
    expect((await runTool("stop_timer", { taskId: t.id }, port())).ok).toBe(true);
    expect((await runTool("pause_timer", { taskId: t.id }, port())).ok).toBe(false);
  });
});
