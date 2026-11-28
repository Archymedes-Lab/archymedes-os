import type { Member, MoatKind, Role, Task } from "./api-types";
import { isOpenTask, rankTasks } from "./compass";
import type { ExampleIntervention } from "./templates";
import type { LoopLink } from "./winning";

/**
 * The prime directive: what each person should do next to reach the goals, and
 * the work the system recommends adding, assigning or stopping.
 *
 * Deterministic and local: no model calls, so a recommendation costs nothing to
 * compute and the same state always gives the same advice. It improves from the
 * company's own history: accepted/dismissed recommendations re-weight each kind,
 * and debriefed tasks correct the impact it predicts for playbook pilots.
 */

export type RecKind = "setup" | "decide" | "pilot" | "align" | "assign" | "rebalance" | "unblock" | "debrief" | "drop";
export type RecAction = "create" | "assign" | "open" | "drop";

export interface Recommendation {
  /** Stable for the same situation, so a dismissal sticks. */
  key: string;
  kind: RecKind;
  action: RecAction;
  title: string;
  why: string;
  goalId: string | null;
  /** The existing task it acts on (assign, open, drop). */
  taskId: string | null;
  /** Who should own it: the new owner for assign, the suggested owner for create. */
  ownerId: string | null;
  description: string;
  doneWhen: string[];
  impact: number;
  confidence: number;
  effortDays: number;
  moat: { kind: MoatKind; note: string; strength: number } | null;
  dueAt: string | null;
  score: number;
}

export interface DirectiveLog {
  tenantId: string;
  key: string;
  kind: RecKind;
  verdict: "accepted" | "dismissed";
  at: string;
  by: string;
}

export interface GoalSignal {
  id: string;
  name: string;
  ownerId: string | null;
  status: "draft" | "active";
  missing: string[];
  /** Chance of reaching the target by the deadline; null when not yet measurable. */
  pWin: number | null;
  /** Decisions on this goal that are still live (drafted through measuring). */
  liveDecisions: number;
}

export interface DirectiveInput {
  now: string;
  tasks: Task[];
  goals: GoalSignal[];
  members: Member[];
  weakest: LoopLink;
  playbook: ExampleIntervention[];
  /** Typical size of one intervention, major units: scales playbook impact. */
  interventionTargetMajor: number;
  /** Mean (actual − predicted) impact on debriefed tasks. */
  calibrationBias: number | null;
  log: DirectiveLog[];
  /** Titles of decisions already made: playbook items already tried there are not suggested again. */
  decisionTitles: string[];
  /** Top shared priorities (ctx-engine) that no open task is working on. */
  sharedPriorities?: { id: string; rank: number; title: string; detail: string; project: string }[];
}

export interface MemberLoad {
  memberId: string;
  openTasks: number;
  openDays: number;
  overdue: number;
}

const DAY = 86_400_000;
/** Ten working days: two weeks of committed work before someone counts as overloaded. */
export const CAPACITY_DAYS = 10;
const DISMISS_DAYS = 30;
const OWNERS: readonly Role[] = ["admin", "executive", "lead", "operator", "finance"];
const DECIDERS: readonly Role[] = ["lead", "executive", "admin"];
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const iso = (ms: number) => new Date(ms).toISOString();

/** Goal weight: work on a goal that is likely to be missed counts up to double. */
export function goalWeight(pWin: number | null | undefined): number {
  return 1 + (pWin == null ? 0.25 : clamp(1 - pWin, 0, 1));
}

export function memberLoads(members: Member[], tasks: Task[], nowIso: string): MemberLoad[] {
  const now = Date.parse(nowIso);
  return members
    .filter((m) => OWNERS.includes(m.role))
    .map((m) => {
      const own = tasks.filter((t) => t.ownerId === m.id && isOpenTask(t));
      return { memberId: m.id, openTasks: own.length, openDays: own.reduce((s, t) => s + t.effortDays, 0), overdue: own.filter((t) => t.dueAt && Date.parse(t.dueAt) < now).length };
    });
}

/** How much this company tends to accept a kind of recommendation: Laplace-smoothed, 1 with no history, 0–2. */
export function acceptance(log: DirectiveLog[], kind: RecKind): number {
  const own = log.filter((l) => l.kind === kind);
  const yes = own.filter((l) => l.verdict === "accepted").length;
  return (2 * (yes + 1)) / (own.length + 2);
}

const LINK: Record<RecKind, LoopLink | null> = { setup: "decisions", decide: "decisions", pilot: null, align: "execution", assign: "execution", rebalance: "execution", unblock: "execution", debrief: "learning", drop: null };

function moatFor(ex: ExampleIntervention): Recommendation["moat"] {
  if (!ex.moat) return null;
  const m = ex.moat.mechanism.toLowerCase();
  const kind: MoatKind = /data/.test(m) ? "proprietary_data" : /playbook|script|checklist|process|routing/.test(m) ? "process" : /prepay|annual|contract|renewal/.test(m) ? "switching_cost" : "know_how";
  return { kind, note: ex.moat.mechanism, strength: clamp(Math.round(ex.moat.pCreatedRetained * 5), 1, 5) };
}

export function recommend(input: DirectiveInput): Recommendation[] {
  const now = Date.parse(input.now);
  const loads = new Map(memberLoads(input.members, input.tasks, input.now).map((l) => [l.memberId, l]));
  const load = (id: string | null) => (id ? (loads.get(id)?.openDays ?? 0) : 0);
  const name = (id: string | null) => input.members.find((m) => m.id === id)?.name ?? "someone";
  const goalOf = (id: string | null) => input.goals.find((g) => g.id === id);
  /** Only people who can work on tasks are ever given one; an auditor only reads. */
  const canOwn = (id: string | null) => !!id && OWNERS.includes(input.members.find((m) => m.id === id)?.role as Role);
  const open = input.tasks.filter(isOpenTask);
  /** Least-loaded eligible person; the preferred one wins ties and gets a day of slack. */
  const pick = (roles: readonly Role[], prefer: string | null = null, avoid: string | null = null): string | null => {
    const pool = input.members.filter((m) => roles.includes(m.role) && m.id !== avoid);
    if (!pool.length) return prefer;
    return pool.map((m) => ({ id: m.id, cost: load(m.id) - (m.id === prefer ? 1 : 0) })).sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id))[0].id;
  };
  const recs: Omit<Recommendation, "score">[] = [];
  const base = { description: "", doneWhen: [] as string[], moat: null, dueAt: null, taskId: null, goalId: null };

  for (const g of input.goals) {
    if (g.status === "draft") {
      recs.push({ ...base, key: `setup.${g.id}`, kind: "setup", action: "create", title: `Finish setting up the goal “${g.name}”`, why: `It needs ${g.missing.join(", ") || "a few details"} before it can be measured or steer the ranking.`, goalId: g.id, ownerId: g.ownerId ?? pick(["admin", "executive"]), doneWhen: ["Goal shows a baseline, a target and a deadline", "Goal is active on Goals"], impact: 4, confidence: 0.9, effortDays: 0.5, moat: { kind: "decision_data", note: "A measured goal", strength: 2 }, dueAt: iso(now + 3 * DAY) });
      continue;
    }
    const risk = g.pWin == null ? 0.5 : 1 - g.pWin;
    if (risk < 0.3) continue;
    // Work from approved decisions is already inside pWin; only the rest can close the remaining gap.
    const coverage = open.filter((t) => t.goalId === g.id && !t.decisionId).reduce((s, t) => s + t.impact * t.confidence, 0);
    if (coverage >= risk * 10) continue;
    const at = g.pWin == null ? "has no forecast yet" : `has a ${Math.round(g.pWin * 100)}% chance of being met`;
    if (g.liveDecisions === 0)
      recs.push({ ...base, key: `decide.${g.id}`, kind: "decide", action: "create", title: `Compare options for “${g.name}” in Orion`, why: `The goal ${at} and no decision is working on it.`, goalId: g.id, ownerId: pick(DECIDERS, g.ownerId), doneWhen: ["Two or more options compared against doing nothing", "Forecast recorded and sent for approval"], impact: 4, confidence: 0.7, effortDays: 1, moat: { kind: "decision_data", note: "A recorded forecast to learn from", strength: 3 }, dueAt: iso(now + 7 * DAY) });
    const tried = [...input.tasks.map((t) => t.title), ...input.decisionTitles].map((t) => t.toLowerCase());
    const fresh = input.playbook.filter((ex) => !tried.some((t) => t.includes(ex.name.toLowerCase())));
    if (g.liveDecisions > 0 && fresh.length === 0)
      recs.push({ ...base, key: `decide.${g.id}.next`, kind: "decide", action: "create", title: `Find the next option for “${g.name}”`, why: `The goal ${at} even with the work already approved, and the playbook is used up. Compare new options against doing nothing in Orion.`, goalId: g.id, ownerId: pick(DECIDERS, g.ownerId), doneWhen: ["Two or more new options compared against doing nothing", "Forecast recorded and sent for approval"], impact: 3, confidence: 0.6, effortDays: 1, moat: { kind: "decision_data", note: "A recorded forecast to learn from", strength: 3 }, dueAt: iso(now + 7 * DAY) });
    for (const ex of fresh.slice(0, 2)) {
      const raw = 1 + (ex.incMajor[1] / Math.max(1, input.interventionTargetMajor)) * 3;
      recs.push({
        ...base,
        key: `pilot.${g.id}.${ex.overlapKey}`,
        kind: "pilot",
        action: "create",
        title: `Pilot: ${ex.name}`,
        why: `The goal ${at}; open work covers too little of the gap. ${ex.hypothesis}`,
        description: ex.hypothesis,
        goalId: g.id,
        ownerId: pick(OWNERS.filter((r) => r !== "finance"), g.ownerId),
        doneWhen: ["Pilot live with a defined group", `Result measured against “${g.name}”`, "Keep, expand or stop decided"],
        impact: clamp(Math.round(raw + (input.calibrationBias ?? 0)), 1, 5),
        confidence: Math.round((ex.p[1] + ex.p[2]) * 100) / 100,
        effortDays: clamp(Math.round(ex.costMajor / 500), 1, 20),
        moat: moatFor(ex),
        dueAt: iso(now + 21 * DAY),
      });
    }
  }

  for (const t of open) {
    if (!t.ownerId) {
      const to = pick(OWNERS, goalOf(t.goalId)?.ownerId ?? null);
      if (to) recs.push({ ...base, key: `assign.${t.id}`, kind: "assign", action: "assign", title: `Give ${t.key} “${t.title}” to ${name(to)}`, why: `Nobody owns it, and ${name(to)} has the lightest load (${load(to)} day${load(to) === 1 ? "" : "s"} open).`, taskId: t.id, goalId: t.goalId, ownerId: to, impact: t.impact, confidence: t.confidence, effortDays: t.effortDays, moat: t.moat });
    }
    const blk = t.blockers.find((b) => !b.resolvedAt && now - Date.parse(b.createdAt) >= 2 * DAY);
    if (blk) {
      const days = Math.floor((now - Date.parse(blk.createdAt)) / DAY);
      recs.push({ ...base, key: `unblock.${t.id}.${blk.id}`, kind: "unblock", action: "create", title: `Clear the blocker on ${t.key}: ${blk.text}`, why: `“${t.title}” has been stuck for ${days} days; blocked work earns nothing.`, goalId: t.goalId, ownerId: pick(DECIDERS, null, t.ownerId), doneWhen: [`Blocker resolved on ${t.key}`], impact: t.impact, confidence: 0.8, effortDays: 0.5, dueAt: iso(now + 2 * DAY) });
    }
    const idle = t.status === "todo" && !t.startedAt && !t.goalId && !t.decisionId && !t.workId;
    const stale = now - Date.parse(t.createdAt) > 30 * DAY;
    const poor = t.impact <= 2 && t.effortDays >= 5;
    if (idle && (stale || poor))
      recs.push({ ...base, key: `drop.${t.id}`, kind: "drop", action: "drop", title: `Stop ${t.key} “${t.title}”`, why: `It moves no goal and ${poor ? `costs ${t.effortDays} days for small impact` : "has not started in 30 days"}. Dropping it frees ${t.effortDays} day${t.effortDays === 1 ? "" : "s"}.`, taskId: t.id, ownerId: canOwn(t.ownerId) ? t.ownerId : canOwn(t.createdBy) ? t.createdBy : pick(DECIDERS), impact: 2, confidence: 0.8, effortDays: t.effortDays });
  }

  // Rebalance: someone over capacity hands their lowest-ranked unstarted task to someone under half.
  const ranked = rankTasks(input.tasks, input.now);
  for (const [id, l] of loads) {
    if (l.openDays <= CAPACITY_DAYS) continue;
    const to = pick(OWNERS, null, id);
    if (!to || load(to) >= CAPACITY_DAYS / 2) continue;
    const t = [...ranked].reverse().find((r) => r.task.ownerId === id && r.task.status === "todo" && !r.task.startedAt && !r.task.workId)?.task;
    if (t) recs.push({ ...base, key: `rebalance.${t.id}.${to}`, kind: "rebalance", action: "assign", title: `Move ${t.key} “${t.title}” to ${name(to)}`, why: `${name(id)} has ${l.openDays} days open, over two weeks; ${name(to)} has ${load(to)}.`, taskId: t.id, goalId: t.goalId, ownerId: to, impact: t.impact, confidence: t.confidence, effortDays: t.effortDays, moat: t.moat });
  }

  // The priorities the whole company agreed on in shared context, with nobody on them.
  for (const p of input.sharedPriorities ?? [])
    recs.push({ ...base, key: `align.${p.project}.${p.id}`, kind: "align", action: "create", title: p.title.length > 120 ? `${p.title.slice(0, 117)}…` : p.title, why: `Shared priority #${p.rank} in ${p.project}, and no open task is working on it.`, description: [p.title, p.detail].filter(Boolean).join("\n\n"), ownerId: pick(DECIDERS), doneWhen: [`Priority “${p.title.slice(0, 80)}” moved forward with proof`], impact: clamp(6 - p.rank, 2, 5), confidence: 0.7, effortDays: 2, moat: null, dueAt: iso(now + 14 * DAY) });

  for (const t of input.tasks.filter((x) => x.status === "done" && !x.debrief && !x.workId))
    recs.push({ ...base, key: `debrief.${t.id}`, kind: "debrief", action: "open", title: `Debrief ${t.key} “${t.title}”`, why: "Compare the impact you expected with what happened: each debrief makes the next forecast better.", taskId: t.id, goalId: t.goalId, ownerId: canOwn(t.ownerId) ? t.ownerId : pick(DECIDERS), impact: 2, confidence: 0.9, effortDays: 0.25, moat: { kind: "decision_data", note: "A forecast-and-outcome pair", strength: 3 } });

  const dismissedAt = new Map<string, number>();
  const accepted = new Set<string>();
  for (const l of input.log) {
    if (l.verdict === "accepted") accepted.add(l.key);
    else dismissedAt.set(l.key, Math.max(dismissedAt.get(l.key) ?? 0, Date.parse(l.at)));
  }
  return recs
    .filter((r) => !accepted.has(r.key) && !(now - (dismissedAt.get(r.key) ?? -Infinity) < DISMISS_DAYS * DAY))
    .map((r) => {
      const value = (r.impact * r.confidence * (1 + (r.moat?.strength ?? 0) / 4)) / Math.max(r.effortDays, 0.5);
      const weakest = LINK[r.kind] === input.weakest ? 1.5 : 1;
      const score = (r.kind === "drop" ? r.effortDays / 4 : value) * goalWeight(goalOf(r.goalId)?.pWin) * weakest * acceptance(input.log, r.kind);
      return { ...r, score: Math.round(score * 1000) / 1000 };
    })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

export type Prime = { kind: "task"; taskId: string; why: string[] } | { kind: "recommendation"; key: string } | null;

/** One thing for this person to do next: their best open task, else the best recommendation meant for them. */
export function primeDirective(memberId: string, input: DirectiveInput, recs: Recommendation[]): Prime {
  const pWin = Object.fromEntries(input.goals.map((g) => [g.id, { name: g.name, pWin: g.pWin }]));
  const mine = rankTasks(input.tasks, input.now, pWin).find((r) => r.task.ownerId === memberId);
  if (mine) return { kind: "task", taskId: mine.task.id, why: mine.reasons };
  const rec = recs.find((r) => r.ownerId === memberId && r.action !== "drop");
  return rec ? { kind: "recommendation", key: rec.key } : null;
}
