import type { RecordBody } from "./events";
import { normEmail } from "./entities";
import { fill, languageOf, type Language } from "./notify-templates";
import { HH_MM, hhmmToMinutes, localDay, localMinutes, nextLocalTime, validLocalAt, validTimeZone, zonedToUtc, zoneCity } from "./zoned";

/**
 * Reminders that arrive when they are useful (pure logic; the vault's Durable Object wires it to its alarm, its
 * records and the channels). What is due:
 *
 * - a scheduled task, `remindBefore` minutes before its local start time;
 * - a calendar meeting, `meetingLead` minutes before it starts (default: within the hour);
 * - a morning digest of the day at a local hour (default 07:30), only when something is scheduled.
 *
 * Each reminder carries a short brief from the vault: for a meeting, who attends and what the vault knows about
 * them (payments, Slack, documents, open forecasts); for a task, its goal and done-when. A reminder has a stable
 * key and is sent at most once; nothing is sent in quiet hours (it waits for their end while still useful);
 * each channel is opt-in.
 */

export type Channel = "email" | "push";

export interface NotifySettings {
  email: string | null;
  /** IANA zone the person lives in. */
  timeZone: string;
  /** A key of the template table ("en", "fr", …); unknown languages fall back to English. */
  language: string;
  /** Local "HH:MM" window with no notifications; null = never quiet. May cross midnight. */
  quiet: { from: string; to: string } | null;
  /** Local "HH:MM" for the morning digest; null = no digest. */
  digest: string | null;
  /** Minutes before a meeting to remind. */
  meetingLead: number;
  /** Timer nudges: "over your estimate" while a timer runs, and "start now?" when a scheduled start arrives untimed. */
  timerNudges: boolean;
  channels: Record<Channel, boolean>;
}

export const DEFAULT_SETTINGS: NotifySettings = {
  email: null,
  timeZone: "UTC",
  language: "en",
  quiet: { from: "21:00", to: "07:00" },
  digest: "07:30",
  meetingLead: 60,
  timerNudges: true,
  channels: { email: false, push: false },
};

export class SettingsError extends Error {}

/** Validates a settings patch over the current settings; throws SettingsError with a readable message. */
export function mergeSettings(cur: NotifySettings, patch: Record<string, unknown>): NotifySettings {
  const out: NotifySettings = { ...cur, channels: { ...cur.channels }, quiet: cur.quiet ? { ...cur.quiet } : null };
  const bad = (m: string): never => {
    throw new SettingsError(m);
  };
  if (patch.email !== undefined) {
    if (patch.email === null || patch.email === "") out.email = null;
    else out.email = normEmail(patch.email) ?? bad("email must be an email address.");
  }
  if (patch.timeZone !== undefined) out.timeZone = validTimeZone(patch.timeZone) ? patch.timeZone : bad("timeZone must be an IANA time zone, e.g. Europe/Berlin.");
  if (patch.language !== undefined) out.language = typeof patch.language === "string" && /^[a-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(patch.language) ? patch.language : bad("language must be a language code, e.g. en.");
  if (patch.quiet !== undefined) {
    if (patch.quiet === null) out.quiet = null;
    else {
      const q = patch.quiet as { from?: unknown; to?: unknown };
      if (typeof q !== "object" || typeof q.from !== "string" || typeof q.to !== "string" || !HH_MM.test(q.from) || !HH_MM.test(q.to)) bad("quiet must be {from, to} as HH:MM.");
      out.quiet = { from: q.from as string, to: q.to as string };
    }
  }
  if (patch.digest !== undefined) out.digest = patch.digest === null ? null : typeof patch.digest === "string" && HH_MM.test(patch.digest) ? patch.digest : bad("digest must be HH:MM or null.");
  if (patch.meetingLead !== undefined) out.meetingLead = typeof patch.meetingLead === "number" && Number.isInteger(patch.meetingLead) && patch.meetingLead >= 5 && patch.meetingLead <= 240 ? patch.meetingLead : bad("meetingLead must be 5-240 minutes.");
  if (patch.timerNudges !== undefined) out.timerNudges = typeof patch.timerNudges === "boolean" ? patch.timerNudges : bad("timerNudges must be true or false.");
  if (patch.channels !== undefined) {
    const c = patch.channels as Record<string, unknown>;
    if (!c || typeof c !== "object") bad("channels must be {email, push}.");
    for (const k of ["email", "push"] as const) if (c[k] !== undefined) out.channels[k] = c[k] === true ? true : c[k] === false ? false : bad(`channels.${k} must be true or false.`);
  }
  if (out.channels.email && !out.email) bad("Add an email address before turning on email.");
  return out;
}

// ---- what is scheduled ----

/** A scheduled OS task, as the vault stores it (kind "task", source "os"). */
export interface TaskItem {
  id: string;
  key: string;
  title: string;
  /** Local "YYYY-MM-DDTHH:MM" in `tz`; null for an unscheduled task synced only because its timer runs. */
  at: string | null;
  tz: string;
  remindBefore: number;
  status: "todo" | "doing" | "blocked" | "done" | "dropped";
  goal?: string | null;
  doneWhen?: string[];
  estimateMinutes?: number | null;
  /** The task's timer: when the running session started (null = not running) and minutes logged before it. */
  timer?: { runningSince: string | null; elapsedMinutes: number } | null;
}

export interface EventItem {
  id: string;
  title: string;
  /** ISO date-time (all-day events, with a date only, are not reminded). */
  start: string;
  status: string;
  organizer: string | null;
  attendees: string[];
}

export function taskFromRecord(r: RecordBody): TaskItem | null {
  const d = r.data as Record<string, unknown>;
  if (r.kind !== "task" || !validTimeZone(d.tz) || (d.at !== null && d.at !== undefined && !validLocalAt(d.at))) return null;
  const timer = d.timer as TaskItem["timer"];
  return {
    id: String(d.id ?? r.externalId),
    key: String(d.key ?? ""),
    title: r.title ?? "",
    at: (d.at as string | null | undefined) ?? null,
    tz: d.tz,
    estimateMinutes: typeof d.estimateMinutes === "number" ? d.estimateMinutes : null,
    timer: timer && typeof timer === "object" ? { runningSince: typeof timer.runningSince === "string" ? timer.runningSince : null, elapsedMinutes: Number(timer.elapsedMinutes) || 0 } : null,
    remindBefore: typeof d.remindBefore === "number" ? d.remindBefore : 30,
    status: (d.status as TaskItem["status"]) ?? "todo",
    goal: typeof d.goal === "string" ? d.goal : null,
    doneWhen: Array.isArray(d.doneWhen) ? (d.doneWhen as unknown[]).filter((x): x is string => typeof x === "string") : [],
  };
}

export function eventFromRecord(r: RecordBody): EventItem | null {
  const d = r.data as Record<string, unknown>;
  if (r.kind !== "event" || typeof d.start !== "string" || !d.start.includes("T")) return null;
  return { id: r.recordId, title: r.title ?? "", start: d.start, status: String(d.status ?? "confirmed"), organizer: typeof d.organizer === "string" ? d.organizer : null, attendees: Array.isArray(d.attendees) ? (d.attendees as unknown[]).filter((x): x is string => typeof x === "string") : [] };
}

// ---- planning: what is due now, and when to wake next ----

export type Reminder =
  | { kind: "task"; key: string; fireAt: number; startsAt: number; task: TaskItem }
  | { kind: "event"; key: string; fireAt: number; startsAt: number; event: EventItem }
  | { kind: "over"; key: string; fireAt: number; task: TaskItem; estimate: number }
  | { kind: "start"; key: string; fireAt: number; startsAt: number; task: TaskItem }
  | { kind: "digest"; key: string; fireAt: number; day: string; items: DigestItem[] };

export type DigestItem = { kind: "task"; startsAt: number; task: TaskItem } | { kind: "event"; startsAt: number; event: EventItem };

export interface Plan {
  due: Reminder[];
  /** The earliest future moment something becomes due (or quiet hours end), if any. */
  next: number | null;
  /** Due now but held by quiet hours. */
  held: number;
}

const MIN = 60_000;
/** A reminder that could not go out on time is still useful for a few minutes after the start, then dropped. */
export const LATE_MS = 5 * MIN;
/** "Over your estimate" is useful for half an hour; "start now?" for a quarter of an hour. */
export const OVER_WINDOW_MS = 30 * MIN;
export const START_WINDOW_MS = 15 * MIN;
/** A digest is useful until mid-morning: up to three hours after its time. */
export const DIGEST_WINDOW_MS = 3 * 60 * MIN;

const open = (t: TaskItem) => t.status === "todo" || t.status === "doing" || t.status === "blocked";

export function taskKey(t: Pick<TaskItem, "id" | "tz"> & { at: string }): string {
  return `task:${t.id}:${t.at}:${t.tz}`;
}
export function eventKey(e: EventItem): string {
  return `event:${e.id}:${e.start}`;
}

export function inQuiet(ms: number, s: NotifySettings): boolean {
  if (!s.quiet) return false;
  const from = hhmmToMinutes(s.quiet.from);
  const to = hhmmToMinutes(s.quiet.to);
  if (from === to) return false;
  const m = localMinutes(ms, s.timeZone);
  return from < to ? m >= from && m < to : m >= from || m < to;
}

function quietEnd(ms: number, s: NotifySettings): number {
  return s.quiet ? nextLocalTime(ms, s.quiet.to, s.timeZone) : ms;
}

/** Everything reminders are made from: a pure function of the clock, the settings, the items and what was sent. */
export function plan(input: { now: number; settings: NotifySettings; tasks: TaskItem[]; events: EventItem[]; sent(key: string): boolean; self?: string[] }): Plan {
  const { now, settings: s } = input;
  const candidates: { r: Reminder; expires: number }[] = [];
  const dayItems: DigestItem[] = [];
  for (const t of input.tasks) {
    if (!open(t) || !validTimeZone(t.tz)) continue;
    const since = t.timer?.runningSince ? Date.parse(t.timer.runningSince) : NaN;
    if (s.timerNudges && t.estimateMinutes && !Number.isNaN(since)) {
      // A running timer passes the estimate: once per session.
      const fireAt = since + Math.max(0, t.estimateMinutes - (t.timer?.elapsedMinutes ?? 0)) * MIN;
      candidates.push({ r: { kind: "over", key: `over:${t.id}:${t.timer!.runningSince}`, fireAt, task: t, estimate: t.estimateMinutes }, expires: fireAt + OVER_WINDOW_MS });
    }
    if (!t.at || !validLocalAt(t.at)) continue;
    const startsAt = zonedToUtc(t.at, t.tz);
    dayItems.push({ kind: "task", startsAt, task: t });
    candidates.push({ r: { kind: "task", key: taskKey({ ...t, at: t.at }), fireAt: startsAt - Math.max(0, t.remindBefore) * MIN, startsAt, task: t }, expires: startsAt + LATE_MS });
    // The start time arrives and no timer runs: one nudge (not when the reminder itself was at the start).
    if (s.timerNudges && t.remindBefore > 0 && Number.isNaN(since)) candidates.push({ r: { kind: "start", key: `start:${t.id}:${t.at}:${t.tz}`, fireAt: startsAt, startsAt, task: t }, expires: startsAt + START_WINDOW_MS });
  }
  for (const e of input.events) {
    const startsAt = Date.parse(e.start);
    if (e.status === "cancelled" || Number.isNaN(startsAt)) continue;
    dayItems.push({ kind: "event", startsAt, event: e });
    candidates.push({ r: { kind: "event", key: eventKey(e), fireAt: startsAt - s.meetingLead * MIN, startsAt, event: e }, expires: startsAt + LATE_MS });
  }
  if (s.digest) {
    // Today's digest and tomorrow's (for the wake-up time): each only when that local day has something on it.
    for (const offset of [0, 1]) {
      const day = localDay(now + offset * 86_400_000, s.timeZone);
      const fireAt = zonedToUtc(`${day}T${s.digest}`, s.timeZone);
      const items = dayItems.filter((i) => localDay(i.startsAt, s.timeZone) === day && i.startsAt >= fireAt).sort((a, b) => a.startsAt - b.startsAt);
      if (items.length) candidates.push({ r: { kind: "digest", key: `digest:${day}`, fireAt, day, items }, expires: fireAt + DIGEST_WINDOW_MS });
    }
  }
  const due: Reminder[] = [];
  let next: number | null = null;
  let held = 0;
  const wake = (t: number) => (next = next === null ? t : Math.min(next, t));
  for (const { r, expires } of candidates) {
    if (input.sent(r.key) || now >= expires) continue;
    // The earliest moment this may go out: its time, or the end of the quiet hours it falls in.
    const at = Math.max(r.fireAt, now);
    const allowed = inQuiet(at, s) ? quietEnd(at, s) : at;
    if (allowed >= expires) continue;
    if (allowed <= now) due.push(r);
    else {
      if (r.fireAt <= now) held++;
      wake(allowed);
    }
  }
  due.sort((a, b) => a.fireAt - b.fireAt);
  return { due, next, held };
}

// ---- briefs: what the vault knows, in 2-4 lines ----

export interface PartyFacts {
  email: string;
  name: string;
  payments: { at: string; amountMinor: number; currency: string }[];
  messages: { at: string }[];
  files: { at: string; title: string }[];
}

export interface Formatter {
  lang: Language;
  tz: string;
  time(ms: number): string;
  when(ms: number): string;
  day(ms: number): string;
  money(minor: number, currency: string): string;
  list(items: string[]): string;
}

export function formatter(settings: Pick<NotifySettings, "language" | "timeZone">): Formatter {
  const lang = languageOf(settings.language);
  const tz = settings.timeZone;
  const time = new Intl.DateTimeFormat(lang.locale, { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const when = new Intl.DateTimeFormat(lang.locale, { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const day = new Intl.DateTimeFormat(lang.locale, { timeZone: tz, day: "numeric", month: "short" });
  const list = new Intl.ListFormat(lang.locale, { style: "long", type: "conjunction" });
  return {
    lang,
    tz,
    time: (ms) => time.format(ms),
    // ICU builds disagree on "Wed, 2 Dec" vs "Wed 2 Dec" for English; one reminder must read the same from any server.
    when: (ms) => `${lang.locale.startsWith("en") ? when.format(ms).replace(/^([A-Za-z]{2,4}),\s+(\d)/, "$1 $2") : when.format(ms)} (${zoneCity(tz)})`,
    day: (ms) => day.format(ms),
    money(minor, currency) {
      try {
        const f = new Intl.NumberFormat(lang.locale, { style: "currency", currency: currency.toUpperCase() });
        return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
      } catch {
        return `${currency.toUpperCase()} ${minor}`;
      }
    },
    list: (items) => list.format(items),
  };
}

const MAX_LINES = 4;

/** For a meeting: who is in it, then what the vault knows about the first few of them, then open forecasts. */
export function meetingBrief(f: Formatter, parties: PartyFacts[], forecasts: { goal: string; due: string }[], startsAt: number): string[] {
  const lines = [fill(f.lang, "event.starts", { when: f.when(startsAt) })];
  if (parties.length) {
    const shown = parties.slice(0, 4).map((p) => p.name);
    if (parties.length > 4) shown.push(fill(f.lang, "event.more", { n: parties.length - 4 }));
    lines.push(fill(f.lang, "event.with", { people: f.list(shown) }));
  }
  let known = 0;
  for (const p of parties) {
    if (lines.length >= MAX_LINES) break;
    const facts: string[] = [];
    const pays = [...p.payments].sort((a, b) => a.at.localeCompare(b.at));
    if (pays.length) {
      const last = pays[pays.length - 1];
      facts.push(fill(f.lang, "brief.paid", { n: pays.length, amount: f.money(last.amountMinor, last.currency), date: f.day(Date.parse(last.at)) }));
    }
    if (p.messages.length) facts.push(fill(f.lang, "brief.messages", { n: p.messages.length, date: f.day(Math.max(...p.messages.map((m) => Date.parse(m.at)))) }));
    const doc = [...p.files].sort((a, b) => b.at.localeCompare(a.at))[0];
    if (doc) facts.push(fill(f.lang, "brief.file", { title: doc.title.slice(0, 80), date: f.day(Date.parse(doc.at)) }));
    if (!facts.length) continue;
    known++;
    lines.push(fill(f.lang, "brief.person", { name: p.name, facts: facts.join("; ") }));
  }
  for (const fc of forecasts) {
    if (lines.length >= MAX_LINES) break;
    lines.push(fill(f.lang, "brief.forecast", { goal: fc.goal.slice(0, 100), date: f.day(Date.parse(fc.due)) }));
  }
  if (!known && !forecasts.length && parties.length && lines.length < MAX_LINES) lines.push(fill(f.lang, "brief.unknown"));
  return lines.slice(0, MAX_LINES);
}

/** For a task: when it starts, its goal and what done looks like. */
export function taskBrief(f: Formatter, t: TaskItem, startsAt: number): string[] {
  const lines = [fill(f.lang, "task.starts", { key: t.key, when: f.when(startsAt) })];
  if (t.goal) lines.push(fill(f.lang, "task.goal", { goal: t.goal.slice(0, 120) }));
  if (t.doneWhen?.length) lines.push(fill(f.lang, "task.doneWhen", { list: f.list(t.doneWhen.slice(0, 3).map((x) => x.slice(0, 100))) }));
  return lines.slice(0, MAX_LINES);
}

/**
 * The people in a meeting worth briefing on: attendees and organizer, without the person themselves, each with
 * what the vault links to them. `self` are the person's own addresses.
 */
export function attendeesOf(e: EventItem, self: string[]): string[] {
  const me = new Set(self.map((x) => x.toLowerCase()));
  const out: string[] = [];
  for (const a of [e.organizer, ...e.attendees]) {
    const em = normEmail(a);
    if (em && !me.has(em) && !out.includes(em)) out.push(em);
  }
  return out;
}

/** Groups records linked to one person into the facts a brief uses. */
export function partyFacts(email: string, display: string, records: RecordBody[]): PartyFacts {
  const p: PartyFacts = { email, name: display && display !== email ? `${display}` : email, payments: [], messages: [], files: [] };
  // The entity may have been named by its first sighting (a bare address in an invite): prefer a real name,
  // a billing name first, then a chat display name.
  if (p.name === email) {
    const named = [...records.filter((r) => r.kind === "payment").map((r) => r.data.name), ...records.filter((r) => r.kind === "message").map((r) => r.data.userName)].find((x): x is string => typeof x === "string" && x.trim().length > 0);
    if (named) p.name = named.trim().slice(0, 80);
  }
  for (const r of records) {
    const d = r.data as Record<string, unknown>;
    if (r.kind === "payment" && d.status === "succeeded") p.payments.push({ at: r.occurredAt, amountMinor: Number(d.amount ?? 0) - Number(d.amountRefunded ?? 0), currency: String(d.currency ?? "usd") });
    else if (r.kind === "message") p.messages.push({ at: r.occurredAt });
    else if (r.kind === "file") p.files.push({ at: typeof d.modifiedTime === "string" ? d.modifiedTime : r.occurredAt, title: r.title ?? String(d.name ?? "") });
  }
  return p;
}

// ---- messages ----

export interface Message {
  key: string;
  title: string;
  lines: string[];
  /** Where a tap goes: the task, or the agenda. */
  url: string;
  /** Collapses repeats on a device (same key = same notification). */
  tag: string;
}

export function compose(r: Reminder, f: Formatter, brief: string[], appOrigin: string): Message {
  const app = `${appOrigin.replace(/\/$/, "")}/app/`;
  const untitled = fill(f.lang, "untitled");
  if (r.kind === "task") {
    return { key: r.key, title: fill(f.lang, "task.title", { time: f.time(r.startsAt), title: r.task.title || untitled, key: r.task.key }), lines: brief, url: `${app}?task=${encodeURIComponent(r.task.id)}#compass`, tag: r.key };
  }
  if (r.kind === "over") {
    const elapsed = Math.round((r.task.timer?.elapsedMinutes ?? 0) + (r.task.timer?.runningSince ? (r.fireAt - Date.parse(r.task.timer.runningSince)) / MIN : 0));
    return { key: r.key, title: fill(f.lang, "over.title", { estimate: r.estimate, key: r.task.key }), lines: [fill(f.lang, "over.body", { title: r.task.title || untitled, n: elapsed, elapsed })], url: `${app}?task=${encodeURIComponent(r.task.id)}#compass`, tag: `timer:${r.task.id}` };
  }
  if (r.kind === "start") {
    return { key: r.key, title: fill(f.lang, "start.title", { key: r.task.key }), lines: [fill(f.lang, "start.body", { title: r.task.title || untitled, time: f.time(r.startsAt) })], url: `${app}?task=${encodeURIComponent(r.task.id)}#compass`, tag: `timer:${r.task.id}` };
  }
  if (r.kind === "event") {
    return { key: r.key, title: fill(f.lang, "event.title", { time: f.time(r.startsAt), title: r.event.title || untitled }), lines: brief, url: `${app}#today`, tag: r.key };
  }
  const lines = r.items.slice(0, 8).map((i) => (i.kind === "task" ? fill(f.lang, "digest.task", { time: f.time(i.startsAt), key: i.task.key, title: i.task.title || untitled }) : fill(f.lang, "digest.event", { time: f.time(i.startsAt), title: i.event.title || untitled })));
  return { key: r.key, title: fill(f.lang, "digest.title", { n: r.items.length }), lines, url: `${app}#today`, tag: r.key };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plain, short email: the same words as the push, one link. */
export function emailOf(m: Message, f: Formatter): { subject: string; text: string; html: string } {
  const open = fill(f.lang, "open");
  const footer = fill(f.lang, "footer");
  const text = [m.title, "", ...m.lines, "", `${open}: ${m.url}`, "", footer].join("\n");
  const html = `<!doctype html><html lang="${esc(f.lang.locale)}"><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px">`
    + `<p style="font-size:17px;font-weight:600;margin:0 0 12px">${esc(m.title)}</p>`
    + m.lines.map((l) => `<p style="margin:0 0 6px">${esc(l)}</p>`).join("")
    + `<p style="margin:16px 0"><a href="${esc(m.url)}" style="color:#1d4ed8">${esc(open)}</a></p>`
    + `<p style="margin:0;color:#666;font-size:12px">${esc(footer)}</p></body></html>`;
  return { subject: m.title.slice(0, 150), text, html };
}

/** What a push carries (kept small: push services cap payloads near 4 KB). */
export function pushPayloadOf(m: Message): string {
  return JSON.stringify({ title: m.title.slice(0, 120), body: m.lines.join("\n").slice(0, 600), url: m.url, tag: m.tag.slice(0, 120) });
}

// ---- email: Resend over HTTP ----

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ResendConfig {
  apiKey: string;
  from: string;
}

/** One email through Resend. The Idempotency-Key makes a retried send of the same reminder a no-op at Resend too. */
export async function sendEmail(doFetch: Fetch, cfg: ResendConfig, to: string, mail: { subject: string; text: string; html: string }, idempotencyKey: string): Promise<{ ok: boolean; status: number; id?: string; error?: string }> {
  const r = await doFetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey.slice(0, 256) },
    body: JSON.stringify({ from: cfg.from, to: [to], subject: mail.subject, text: mail.text, html: mail.html }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  return r.ok ? { ok: true, status: r.status, id: j.id } : { ok: false, status: r.status, error: j.message ?? j.name ?? `Resend answered ${r.status}` };
}
