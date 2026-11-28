import type { AuditEvent } from "./api-types";

/**
 * "Since you last looked": the audit trail as short sentences a person reads in
 * seconds. Only what changed work, decisions, results or data; never note text.
 */

export type ActivityTone = "good" | "warn" | "bad" | "neutral";
export interface ActivityItem {
  at: string;
  who: string;
  text: string;
  tone: ActivityTone;
  /** What to open: a task or decision id. */
  ref: { kind: "task" | "decision"; id: string } | null;
}

interface Names {
  member(id: string): string;
  task(id: string): { key: string; title: string } | null;
  decision(id: string): string | null;
}

const LINES: Record<string, (n: { task: string; decision: string; detail: string }) => [string, ActivityTone]> = {
  "task.created": (n) => [`added ${n.task}`, "neutral"],
  "task.done": (n) => [`finished ${n.task} with proof`, "good"],
  "task.blocked": (n) => [`is blocked on ${n.task}: ${n.detail}`, "bad"],
  "task.unblocked": (n) => [`cleared a blocker on ${n.task}`, "good"],
  "task.assigned": (n) => [`gave ${n.task} to ${n.detail}`, "neutral"],
  "task.dropped": (n) => [`dropped ${n.task}`, "warn"],
  "task.debriefed": (n) => [`debriefed ${n.task}`, "good"],
  "task.noted": (n) => [`added context to ${n.task}`, "neutral"],
  "decision.created": (n) => [`framed a decision: ${n.decision}`, "neutral"],
  "approval.approve": (n) => [`approved ${n.decision}`, "good"],
  "approval.reject": (n) => [`rejected ${n.decision}`, "warn"],
  "approval.request_evidence": (n) => [`asked for evidence on ${n.decision}`, "warn"],
  "delivery.verified": (n) => [`verified delivery of ${n.decision}`, "good"],
  "delivery.rejected": (n) => [`sent back delivery of ${n.decision}`, "bad"],
  "outcome.verified": () => ["verified a result against its forecast", "good"],
  "outcome.disputed": () => ["disputed a measured result", "warn"],
  "import.committed": () => ["brought in new data", "good"],
  "objective.created": () => ["set a new goal", "neutral"],
  "directive.accepted": (n) => [`took a recommendation: ${n.detail}`, "neutral"],
  "context.synced": (n) => [`read the shared context (${n.detail})`, "neutral"],
};

export function activitySince(audit: AuditEvent[], since: string, names: Names, limit = 30): ActivityItem[] {
  return audit
    .filter((e) => e.at > since && LINES[e.action])
    .sort((a, b) => b.seq - a.seq)
    .slice(0, limit)
    .map((e) => {
      const [kind, id] = e.resource.split("/") as [string, string];
      const t = kind === "task" ? names.task(id) : null;
      const d = kind === "decision" || kind === "work" ? names.decision(id) : null;
      const [text, tone] = LINES[e.action]({ task: t ? `${t.key} “${t.title}”` : "a task", decision: d ? `“${d}”` : "a decision", detail: (e.detail ?? "").slice(0, 120) });
      return { at: e.at, who: e.actorId === "system" ? "Archymedes" : names.member(e.actorId), text, tone, ref: t ? { kind: "task", id } : d && kind === "decision" ? { kind: "decision", id } : null };
    });
}
