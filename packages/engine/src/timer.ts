import type { Task } from "./api-types";

/**
 * Task timers: a log of start / pause / stop entries on the task (ISO instants), from which everything is derived:
 * whether it runs, the minutes spent, when it should finish against the estimate. Nothing ticks in storage, so a
 * reload, another device or the vault all read the same state.
 *
 * Rules: one running timer per person (starting another pauses the first); a task's estimate may be set or changed
 * only before its first start, so it is a forecast, not a description of what happened.
 */

export type TimerAction = "start" | "pause" | "stop";
export interface TimeEntry {
  at: string;
  action: TimerAction;
  by: string;
}

export interface Session {
  start: number;
  end: number | null;
  by: string;
}

export interface TimerState {
  running: boolean;
  /** When the running session began (ISO), if running. */
  since: string | null;
  by: string | null;
  /** Total minutes logged, including the running session up to `now`. */
  elapsedMinutes: number;
  /** Minutes logged before the running session. */
  loggedMinutes: number;
  sessions: Session[];
  /** Whether the task has ever been started. */
  started: boolean;
  stopped: boolean;
}

const MIN = 60_000;

export function sessions(log: TimeEntry[] = []): Session[] {
  const out: Session[] = [];
  let open: Session | null = null;
  for (const e of log) {
    const t = Date.parse(e.at);
    if (e.action === "start") {
      if (!open) open = { start: t, end: null, by: e.by };
    } else if (open) {
      open.end = Math.max(open.start, t);
      out.push(open);
      open = null;
    }
  }
  if (open) out.push(open);
  return out;
}

export function timerState(log: TimeEntry[] | undefined, nowMs: number): TimerState {
  const ss = sessions(log);
  const last = ss[ss.length - 1];
  const running = Boolean(last && last.end === null);
  const logged = ss.filter((s) => s.end !== null).reduce((n, s) => n + (s.end! - s.start), 0) / MIN;
  const live = running ? Math.max(0, nowMs - last.start) / MIN : 0;
  return {
    running,
    since: running ? new Date(last.start).toISOString() : null,
    by: running ? last.by : null,
    elapsedMinutes: logged + live,
    loggedMinutes: logged,
    sessions: ss,
    started: ss.length > 0,
    stopped: log?.[log.length - 1]?.action === "stop",
  };
}

export interface Pace {
  /** While running with an estimate: when it should finish (ms). */
  finishAt: number | null;
  /** Minutes over the estimate (0 when within it). */
  overBy: number;
  /** Elapsed ÷ estimate, for a ring or bar (may exceed 1). */
  ratio: number | null;
}

export function pace(state: TimerState, estimateMinutes: number | null | undefined, nowMs: number): Pace {
  if (!estimateMinutes) return { finishAt: null, overBy: 0, ratio: null };
  const left = estimateMinutes - state.elapsedMinutes;
  return { finishAt: state.running && left > 0 ? nowMs + left * MIN : null, overBy: left < 0 ? Math.round(-left) : 0, ratio: state.elapsedMinutes / estimateMinutes };
}

export class TimerError extends Error {
  constructor(
    readonly code: "invalid_transition" | "conflict",
    message: string,
  ) {
    super(message);
  }
}

/** The entries one action appends to one task's log (pure; throws TimerError on a move that makes no sense). */
export function timerStep(log: TimeEntry[] | undefined, action: TimerAction, by: string, at: string): TimeEntry[] {
  const st = timerState(log, Date.parse(at));
  if (action === "start") {
    if (st.running && st.by === by) throw new TimerError("invalid_transition", "The timer is already running.");
    if (st.running) throw new TimerError("conflict", "Someone else's timer is running on this task.");
    return [{ at, action, by }];
  }
  if (action === "pause") {
    if (!st.running) throw new TimerError("invalid_transition", "The timer is not running.");
    return [{ at, action, by }];
  }
  if (!st.started) throw new TimerError("invalid_transition", "The timer was never started.");
  if (st.stopped) throw new TimerError("invalid_transition", "The timer is already stopped.");
  return [{ at, action: "stop", by }];
}

/** A person's running timer, if any, across tasks. */
export function runningFor(tasks: Pick<Task, "id" | "timeLog">[], by: string, nowMs: number): string | null {
  for (const t of tasks) {
    const st = timerState(t.timeLog, nowMs);
    if (st.running && st.by === by) return t.id;
  }
  return null;
}

// ---- rewards and learning: accuracy, never speed ----

export const ON_ESTIMATE_BAND = 0.25;
export const FOCUS_SESSION_MIN = 25;

/**
 * On estimate: an estimate set before the first start (estimates lock at start) and actual time within ±25% of it.
 * The band is symmetric, so padding an estimate pays no better than rushing.
 */
export function onEstimate(t: Pick<Task, "estimateMinutes" | "estimateSetAt" | "timeLog">, nowMs: number): boolean {
  const est = t.estimateMinutes;
  if (!est || !t.estimateSetAt) return false;
  const st = timerState(t.timeLog, nowMs);
  if (!st.started || Date.parse(t.estimateSetAt) > st.sessions[0].start) return false;
  return Math.abs(st.elapsedMinutes - est) <= ON_ESTIMATE_BAND * est;
}

/**
 * How long work really takes against its estimates: the geometric mean of actual ÷ estimate over finished tasks
 * timed against a pre-start estimate. `factor` is shrunk towards 1 with few observations (n / (n + 3)), so one odd
 * task cannot swing the ranking.
 */
export function effortCalibration(tasks: Pick<Task, "status" | "estimateMinutes" | "estimateSetAt" | "timeLog">[], nowMs: number): { n: number; ratio: number | null; factor: number } {
  const logs: number[] = [];
  for (const t of tasks) {
    if (t.status !== "done" || !t.estimateMinutes || !t.estimateSetAt) continue;
    const st = timerState(t.timeLog, nowMs);
    if (!st.started || st.elapsedMinutes < 1 || Date.parse(t.estimateSetAt) > st.sessions[0].start) continue;
    logs.push(Math.log(st.elapsedMinutes / t.estimateMinutes));
  }
  if (!logs.length) return { n: 0, ratio: null, factor: 1 };
  const mean = logs.reduce((s, x) => s + x, 0) / logs.length;
  const ratio = Math.exp(mean);
  const w = logs.length / (logs.length + 3);
  return { n: logs.length, ratio, factor: Math.exp(w * mean) };
}
