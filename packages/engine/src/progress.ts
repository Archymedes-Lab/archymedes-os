import type { AuditEvent } from "./api-types";

/**
 * Progress, the game layer: XP, levels, a daily streak and achievements, all
 * computed from the audit trail. Nothing is stored separately, so it cannot
 * drift from what really happened, and it can be recomputed at any time.
 *
 * Rewards favour what moves a goal and closes the loop (proof, debriefs,
 * approvals, reviewed outcomes, data), not busywork: cheap actions (adding a
 * task, a note, accepting a recommendation) earn little and are capped per day.
 */

export interface Reward {
  xp: number;
  label: string;
  /** Rewarded at most this many times per person per day. */
  dailyCap?: number;
  /** Rewarded once per thing it happened to (a task, a blocker), however often it is repeated. */
  once?: "resource" | "resource+detail";
}

export const REWARDS: Record<string, Reward> = {
  "task.done": { xp: 25, label: "Delivered with proof", once: "resource", dailyCap: 8 },
  "task.debriefed": { xp: 20, label: "Closed the loop", once: "resource" },
  "task.unblocked": { xp: 10, label: "Cleared a blocker", once: "resource+detail", dailyCap: 6 },
  "task.created": { xp: 2, label: "Added a task", dailyCap: 5 },
  "task.noted": { xp: 3, label: "Added context", dailyCap: 5 },
  "task.dropped": { xp: 5, label: "Cut work that moved no goal", dailyCap: 3 },
  "directive.accepted": { xp: 3, label: "Took a recommendation", dailyCap: 5 },
  "decision.created": { xp: 5, label: "Framed a decision", dailyCap: 3 },
  "evaluation.requested": { xp: 10, label: "Compared options in Orion", dailyCap: 3 },
  "approval.approve": { xp: 30, label: "Approved a decision", once: "resource" },
  "evidence.submitted": { xp: 10, label: "Submitted evidence", dailyCap: 5 },
  "delivery.verified": { xp: 20, label: "Verified a delivery", once: "resource" },
  "outcome.verified": { xp: 40, label: "Reviewed a result", once: "resource" },
  "outcome.disputed": { xp: 40, label: "Reviewed a result", once: "resource" },
  "import.committed": { xp: 15, label: "Brought in data", dailyCap: 3 },
  "objective.created": { xp: 10, label: "Set a goal", dailyCap: 2 },
  "context.connected": { xp: 10, label: "Linked shared context", dailyCap: 1 },
};

export interface Achievement {
  key: string;
  label: string;
  hint: string;
  earned: boolean;
  at: string | null;
  /** 0–1 towards earning it. */
  progress: number;
}

const ACHIEVEMENTS: { key: string; label: string; hint: string; action: string; need: number }[] = [
  { key: "first-proof", label: "First proof", hint: "Finish a task with proof of delivery.", action: "task.done", need: 1 },
  { key: "loop-closer", label: "Loop closer", hint: "Debrief a finished task: expected versus actual.", action: "task.debriefed", need: 1 },
  { key: "forecaster", label: "Forecaster", hint: "Debrief five tasks. Your forecasts get sharper with each.", action: "task.debriefed", need: 5 },
  { key: "unblocker", label: "Unblocker", hint: "Clear three blockers.", action: "task.unblocked", need: 3 },
  { key: "decider", label: "Decider", hint: "Approve a decision someone else proposed.", action: "approval.approve", need: 1 },
  { key: "data-driven", label: "Data-driven", hint: "Import real data so goals are measured, not guessed.", action: "import.committed", need: 1 },
  { key: "historian", label: "Historian", hint: "Review a result against its forecast.", action: "outcome.verified", need: 1 },
  { key: "context-keeper", label: "Context keeper", hint: "Add context to tasks ten times.", action: "task.noted", need: 10 },
  { key: "finisher", label: "Finisher", hint: "Deliver ten tasks with proof.", action: "task.done", need: 10 },
];

/** Level n starts at 50·n·(n−1) XP: 0, 100, 300, 600, 1000, … */
export function levelFor(xp: number): { level: number; floor: number; next: number } {
  const level = Math.floor((1 + Math.sqrt(1 + (8 * Math.max(0, xp)) / 100)) / 2);
  return { level, floor: 50 * level * (level - 1), next: 50 * (level + 1) * level };
}

export interface MemberProgress {
  memberId: string;
  xp: number;
  level: number;
  floor: number;
  next: number;
  /** Consecutive days, ending today or yesterday, with at least one rewarded action. */
  streak: number;
  todayXp: number;
}

export interface ProgressView {
  me: MemberProgress;
  team: (MemberProgress & { name: string })[];
  achievements: Achievement[];
  recent: { label: string; xp: number; at: string }[];
}

const day = (iso: string) => iso.slice(0, 10);

/** XP events per member after daily caps, oldest first. */
function rewarded(audit: AuditEvent[]): { actorId: string; action: string; xp: number; label: string; at: string }[] {
  const used = new Map<string, number>();
  const out: { actorId: string; action: string; xp: number; label: string; at: string }[] = [];
  for (const e of [...audit].sort((a, b) => a.seq - b.seq)) {
    const r = REWARDS[e.action];
    if (!r || e.actorId === "system") continue;
    if (r.once) {
      const k = `once|${e.action}|${e.resource}|${r.once === "resource+detail" ? (e.detail ?? "") : ""}`;
      if (used.has(k)) continue;
      used.set(k, 1);
    }
    if (r.dailyCap) {
      const k = `${e.actorId}|${e.action}|${day(e.at)}`;
      const n = used.get(k) ?? 0;
      if (n >= r.dailyCap) continue;
      used.set(k, n + 1);
    }
    out.push({ actorId: e.actorId, action: e.action, xp: r.xp, label: r.label, at: e.at });
  }
  return out;
}

function memberProgress(memberId: string, events: ReturnType<typeof rewarded>, nowIso: string): MemberProgress {
  const mine = events.filter((e) => e.actorId === memberId);
  const xp = mine.reduce((s, e) => s + e.xp, 0);
  const days = new Set(mine.map((e) => day(e.at)));
  const today = day(nowIso);
  let cursor = Date.parse(`${today}T00:00:00.000Z`);
  if (!days.has(today)) cursor -= 86_400_000;
  let streak = 0;
  while (days.has(new Date(cursor).toISOString().slice(0, 10))) {
    streak++;
    cursor -= 86_400_000;
  }
  return { memberId, xp, ...levelFor(xp), streak, todayXp: mine.filter((e) => day(e.at) === today).reduce((s, e) => s + e.xp, 0) };
}

export function progress(audit: AuditEvent[], members: { id: string; name: string }[], meId: string, nowIso: string): ProgressView {
  const events = rewarded(audit);
  const mine = events.filter((e) => e.actorId === meId);
  const achievements = ACHIEVEMENTS.map((a) => {
    const hits = mine.filter((e) => e.action === a.action);
    return { key: a.key, label: a.label, hint: a.hint, earned: hits.length >= a.need, at: hits.length >= a.need ? hits[a.need - 1].at : null, progress: Math.min(1, hits.length / a.need) };
  });
  return {
    me: memberProgress(meId, events, nowIso),
    team: members.map((m) => ({ ...memberProgress(m.id, events, nowIso), name: m.name })).sort((a, b) => b.xp - a.xp),
    achievements,
    recent: mine.slice(-8).reverse().map((e) => ({ label: e.label, xp: e.xp, at: e.at })),
  };
}
