import { canonical } from "./bytes";
import type { RecordBody } from "./events";
import type { TaskItem } from "./notify";
import type { Vault } from "./vault";
import { validLocalAt, validTimeZone, zonedToUtc } from "./zoned";

/**
 * The OS's upcoming schedule, kept in the vault so reminders go out while the OS is closed. The OS sends its whole
 * upcoming window each time (scheduled tasks, plus any task whose timer runs); the vault makes the event log match:
 * new or changed tasks are upserted, finished, dropped or vanished ones become deletions. Sending the same window
 * twice appends nothing.
 *
 * Records: kind "task", source "os", authorClass "self", sealed like every other record. External ids carry the
 * sequence of the state they replace, so a task changed back to an earlier state, or re-added after a deletion, is
 * never mistaken for a replay.
 */

export class ScheduleError extends Error {}

const ID = /^[\w.-]{1,80}$/;
const STATUSES = ["todo", "doing", "blocked", "done", "dropped"] as const;
export const MAX_ITEMS = 500;

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

/** Validates what the OS sent. Throws ScheduleError naming the first problem. */
export function parseSchedule(input: unknown): TaskItem[] {
  const list = (input as { tasks?: unknown })?.tasks;
  if (!Array.isArray(list)) throw new ScheduleError("Send {tasks: [...]}.");
  if (list.length > MAX_ITEMS) throw new ScheduleError(`At most ${MAX_ITEMS} tasks.`);
  const seen = new Set<string>();
  return list.map((raw, i) => {
    const x = raw as Record<string, unknown>;
    const bad = (m: string): never => {
      throw new ScheduleError(`tasks[${i}]: ${m}`);
    };
    if (!x || typeof x !== "object") bad("must be an object");
    if (typeof x.id !== "string" || !ID.test(x.id)) bad("id must be letters, digits, dots, dashes or underscores");
    if (seen.has(x.id as string)) bad("duplicate id");
    seen.add(x.id as string);
    if (!validTimeZone(x.tz)) bad("tz must be an IANA time zone");
    const at = x.at === null || x.at === undefined ? null : validLocalAt(x.at) ? (x.at as string) : bad("at must be YYYY-MM-DDTHH:MM");
    const status = STATUSES.includes(x.status as never) ? (x.status as TaskItem["status"]) : bad("status must be todo, doing, blocked, done or dropped");
    const remindBefore = x.remindBefore === undefined ? 30 : typeof x.remindBefore === "number" && Number.isInteger(x.remindBefore) && x.remindBefore >= 0 && x.remindBefore <= 10_080 ? x.remindBefore : bad("remindBefore must be 0-10080 minutes");
    const estimateMinutes = x.estimateMinutes === undefined || x.estimateMinutes === null ? null : typeof x.estimateMinutes === "number" && x.estimateMinutes > 0 && x.estimateMinutes <= 10_080 ? Math.round(x.estimateMinutes) : bad("estimateMinutes must be 1-10080");
    let timer: TaskItem["timer"] = null;
    if (x.timer !== undefined && x.timer !== null) {
      const t = x.timer as Record<string, unknown>;
      const since = t.runningSince === null || t.runningSince === undefined ? null : typeof t.runningSince === "string" && !Number.isNaN(Date.parse(t.runningSince)) ? new Date(t.runningSince).toISOString() : bad("timer.runningSince must be an ISO instant or null");
      const elapsed = typeof t.elapsedMinutes === "number" && t.elapsedMinutes >= 0 && t.elapsedMinutes < 1e6 ? Math.round(t.elapsedMinutes * 10) / 10 : bad("timer.elapsedMinutes must be a number of minutes");
      timer = { runningSince: since, elapsedMinutes: elapsed };
    }
    if (!at && !timer?.runningSince && (status === "todo" || status === "doing" || status === "blocked")) bad("an open task needs at, or a running timer");
    const doneWhen = Array.isArray(x.doneWhen) ? (x.doneWhen as unknown[]).slice(0, 5).map((d) => clean(d, 300)).filter(Boolean) : [];
    return { id: x.id as string, key: clean(x.key, 40), title: clean(x.title, 200), at, tz: x.tz as string, remindBefore, status, goal: clean(x.goal, 200) || null, doneWhen, estimateMinutes, timer };
  });
}

export const recordIdOf = (taskId: string) => `os:task:${taskId}`;

function recordOf(t: TaskItem, fallbackAt: string): RecordBody {
  const occurredAt = t.at ? new Date(zonedToUtc(t.at, t.tz)).toISOString() : t.timer?.runningSince ?? fallbackAt;
  return {
    recordId: recordIdOf(t.id),
    kind: "task",
    source: "os",
    account: "os",
    externalId: t.id,
    occurredAt,
    authorClass: "self",
    trust: "verified",
    title: t.title,
    data: { id: t.id, key: t.key, at: t.at, tz: t.tz, remindBefore: t.remindBefore, status: t.status, goal: t.goal ?? null, doneWhen: t.doneWhen ?? [], estimateMinutes: t.estimateMinutes ?? null, timer: t.timer ?? null },
  };
}

export interface ScheduleReport {
  upserted: number;
  deleted: number;
  unchanged: number;
}

/** Makes the vault's OS tasks match `items` (the complete upcoming window). */
export async function syncSchedule(vault: Vault, items: TaskItem[], nowIso: string): Promise<ScheduleReport> {
  const report: ScheduleReport = { upserted: 0, deleted: 0, unchanged: 0 };
  const open = new Set<string>();
  for (const t of items) {
    const rid = recordIdOf(t.id);
    const meta = vault.recordMeta(rid);
    if (t.status === "done" || t.status === "dropped") continue;
    open.add(rid);
    const cur = meta && !meta.deleted ? await vault.record(rid) : null;
    const rec = recordOf(t, cur?.occurredAt ?? nowIso);
    if (cur && canonical(cur) === canonical({ ...rec, externalId: cur.externalId })) {
      report.unchanged++;
      continue;
    }
    rec.externalId = `${t.id}@${meta?.eventSeq ?? 0}`;
    await vault.append({ type: "record_upserted", record: rec }, { source: "os", account: "os", externalId: rec.externalId });
    report.upserted++;
  }
  for (const r of await vault.records({ kind: "task", source: "os" })) {
    if (open.has(r.recordId)) continue;
    const meta = vault.recordMeta(r.recordId);
    if (!meta || meta.deleted) continue;
    const was = items.find((t) => recordIdOf(t.id) === r.recordId);
    const reason = was?.status === "done" ? "done in the OS" : was?.status === "dropped" ? "dropped in the OS" : "no longer scheduled in the OS";
    await vault.append({ type: "record_deleted", recordId: r.recordId, reason }, { source: "os", account: "os", externalId: `deleted:${r.recordId}@${meta.eventSeq}` });
    report.deleted++;
  }
  return report;
}
