import type { Task } from "./api-types";

import { calibrated, learn } from "@archymedes/orion/compass/calibrate";
import type { Observation } from "@archymedes/orion/compass/calibrate";
import type { Dims } from "@archymedes/orion/compass/dims";
import { rank } from "@archymedes/orion/compass/rank";
import { fromPoint } from "@archymedes/orion/orion/decision-engine/creative";
import { effortCalibration } from "./timer";

/**
 * Compass, the real one: tasks are ranked by Compass's value model on Orion's
 * beliefs (risk-adjusted cost of delay ÷ effort, in expectation over five-level
 * distributions per dimension), with Compass's simulation giving each task how
 * often it comes first, how often it is in the top five, and its likely rank range.
 * Debriefs calibrate the beliefs the way Compass learns: expected vs actual
 * impact shifts impact beliefs by a shrunk bias. Work blocked on something sinks
 * below work that can start now. Deterministic (seeded).
 */
const DAY = 86_400_000;

export interface RankedTask {
  task: Task;
  /** Compass value: expected risk-adjusted cost of delay per unit of effort. */
  score: number;
  reasons: string[];
  /** Compass simulation over the beliefs. */
  compass?: { pFirst: number; pTop: number; rankLo: number; rankHi: number };
}

/** Still to do: not finished and not dropped. */
export function isOpenTask(t: Pick<Task, "status">): boolean {
  return t.status !== "done" && t.status !== "dropped";
}

const lvl = (x: number) => Math.max(0, Math.min(4, Math.round(x)));
/** Effort in days on Compass's Fibonacci size scale (1 · 2 · 3 · 5 · 8). */
const effortLevel = (days: number) => (days <= 1 ? 0 : days <= 2 ? 1 : days <= 3 ? 2 : days <= 5 ? 3 : 4);

/** A task as Compass beliefs: each dimension a distribution over five levels, tighter where the task says more. */
export function taskDims(t: Task, nowIso: string, goal?: { pWin: number | null }, effortFactor = 1): Dims {
  const now = Date.parse(nowIso);
  const daysLeft = t.dueAt ? (Date.parse(t.dueAt) - now) / DAY : null;
  const urgency = daysLeft == null ? 0 : daysLeft < 0 ? 4 : daysLeft <= 3 ? 3 : daysLeft <= 7 ? 2 : daysLeft <= 30 ? 1 : 0;
  // A goal likely to be missed makes delay costlier: up to three urgency levels.
  const risk = !goal || goal.pWin == null ? 0 : goal.pWin < 0.4 ? 3 : goal.pWin < 0.5 ? 2 : goal.pWin < 0.7 ? 1 : 0;
  const moat = t.moat?.strength ?? 0;
  return {
    impact: fromPoint(t.impact - 1, 0.35 + 0.5 * t.confidence),
    urgency: fromPoint(lvl(urgency + risk), daysLeft == null && !risk ? 0.45 : 0.75),
    reach: fromPoint(t.decisionId ? 3 : t.goalId ? 2 : 1, 0.45),
    confidence: fromPoint(lvl(t.confidence * 4), 0.6),
    // Effort as the team's timed work says it really runs (actual ÷ estimate, shrunk; 1 with no history).
    effort: fromPoint(effortLevel(t.effortDays * effortFactor), 0.6),
    // Work on a goal likely to be missed has leverage on whether it is met at all.
    leverage: fromPoint(lvl((moat > 0 ? Math.min(4, moat) : t.goalId ? 1 : 0) + (risk >= 2 ? 1 : 0)), 0.5),
    reversibility: fromPoint(2, 0.3),
    defensibility: fromPoint(lvl(moat), moat > 0 ? 0.6 : 0.4),
    quality: fromPoint(2, 0.3),
  };
}

/** What debriefs teach: expected vs actual impact, in Compass's terms. */
export function compassLearned(tasks: Task[]) {
  const obs: Observation[] = tasks.filter((t) => t.debrief).map((t) => ({ dim: "impact", predicted: t.impact - 1, actual: t.debrief!.actualImpact - 1 }));
  return learn(obs);
}

export function rankTasks(tasks: Task[], nowIso: string, goals: Record<string, { name: string; pWin: number | null }> = {}): RankedTask[] {
  const now = Date.parse(nowIso);
  const open = tasks.filter(isOpenTask);
  if (!open.length) return [];
  const learned = compassLearned(tasks);
  const { factor } = effortCalibration(tasks, now);
  const ranking = rank(
    open.map((t) => ({ id: t.id, dims: calibrated(taskDims(t, nowIso, t.goalId ? goals[t.goalId] : undefined, factor), learned) })),
    undefined,
    { samples: open.length > 1 ? 400 : 0 },
  );
  const row = new Map(ranking.rows.map((r) => [r.optionId, r]));
  const byId = new Map(open.map((t) => [t.id, t]));
  const ranked = ranking.rows.map((r) => {
    const t = byId.get(r.optionId)!;
    const reasons: string[] = [];
    if (t.dueAt) {
      const daysLeft = (Date.parse(t.dueAt) - now) / DAY;
      if (daysLeft < 0) reasons.push("Overdue");
      else if (daysLeft <= 7) {
        const n = Math.max(1, Math.round(daysLeft));
        reasons.push(`Due in ${n} day${n === 1 ? "" : "s"}`);
      }
    }
    if (t.impact >= 4) reasons.push("High impact");
    if (t.effortDays <= 1 && t.impact >= 3) reasons.push("Quick win");
    if ((t.moat?.strength ?? 0) >= 3) reasons.push("Builds a lasting advantage");
    if (t.decisionId) reasons.push("From an approved decision");
    const goal = t.goalId ? goals[t.goalId] : undefined;
    if (goal?.pWin != null && goal.pWin < 0.5) reasons.push(`Goal at risk: ${goal.name}`);
    const blocked = t.status === "blocked" || t.blockers.some((b) => !b.resolvedAt);
    const open_ = t.blockers.filter((b) => !b.resolvedAt);
    if (blocked) reasons.push(open_.length ? `Blocked: ${open_[0].text}` : "Blocked");
    const x = row.get(t.id)!;
    if (open.length > 2 && x.pFirst >= 0.5) reasons.push(`First in ${Math.round(x.pFirst * 100)}% of Compass runs`);
    return { task: t, score: x.value, reasons, blocked, compass: { pFirst: x.pFirst, pTop: x.pTop, rankLo: x.rankLo, rankHi: x.rankHi } };
  });
  // Like Compass, work that cannot start sinks below work that can; Compass's order holds within each group.
  return [...ranked.filter((r) => !r.blocked), ...ranked.filter((r) => r.blocked)].map(({ blocked: _b, ...r }) => r);
}

/** How well the team predicts impact: mean absolute error and bias (actual − predicted) on debriefed tasks. */
export function taskCalibration(tasks: Task[]): { n: number; meanAbsError: number | null; bias: number | null } {
  const done = tasks.filter((t) => t.debrief);
  if (!done.length) return { n: 0, meanAbsError: null, bias: null };
  const diffs = done.map((t) => t.debrief!.actualImpact - t.impact);
  return { n: done.length, meanAbsError: diffs.reduce((s, d) => s + Math.abs(d), 0) / done.length, bias: diffs.reduce((s, d) => s + d, 0) / done.length };
}
