/**
 * When a task happens, as a time of day. Representation (stored on Task.scheduledAt):
 *
 *   { at: "2026-12-02T14:30", tz: "Asia/Singapore" }
 *
 * `at` is the local wall-clock date and time the person chose (minutes, no seconds, no offset) and `tz` their IANA
 * time zone. The instant is derived when needed (`scheduledInstant`), so "14:30 in Singapore" stays 14:30 in
 * Singapore even if zone rules change, and DST is handled where the time is read. A local time that does not
 * exist (the spring-forward gap) resolves to just after the gap; one that happens twice resolves to the first.
 *
 * Mirrors @archymedes/vault/zoned (Apache-2.0), which the vault uses to send reminders: the two must agree.
 */

export interface Schedule {
  at: string;
  tz: string;
}

export const DEFAULT_REMIND_BEFORE = 30;
const LOCAL_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmts.set(tz, f);
  }
  return f;
}

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64 || !/^[A-Za-z][\w+\-/]*$/.test(tz)) return false;
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
}

export function validLocalAt(at: unknown): at is string {
  if (typeof at !== "string") return false;
  const m = LOCAL_AT.exec(at);
  if (!m) return false;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2200 && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d && h < 24 && mi < 60;
}

function offsetMs(ms: number, tz: string): number {
  const o: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second) - Math.floor(ms / 1000) * 1000;
}

/** The instant (ms since epoch) a schedule names. */
export function scheduledInstant(s: Schedule): number {
  const m = LOCAL_AT.exec(s.at);
  if (!m) throw new Error(`Not a local date-time: ${s.at}`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const o1 = offsetMs(wall - 43_200_000, s.tz);
  const o2 = offsetMs(wall + 43_200_000, s.tz);
  for (const c of [...new Set([wall - o1, wall - o2])].sort((a, b) => a - b)) if (c + offsetMs(c, s.tz) === wall) return c;
  return wall - Math.min(o1, o2);
}

/** The local "YYYY-MM-DDTHH:MM" in `tz` at instant `ms` (for pre-filling a picker). */
export function toLocalAt(ms: number, tz: string): string {
  const o: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return `${o.year}-${o.month}-${o.day}T${String(+o.hour % 24).padStart(2, "0")}:${o.minute}`;
}

export const zoneCity = (tz: string) => (tz === "UTC" || tz === "Etc/UTC" ? "UTC" : (tz.split("/").pop() ?? tz).replace(/_/g, " "));

/** "Wed, 2 Dec, 14:30 (Singapore)": the day, the time of day, and whose clock it is. */
export function formatSchedule(s: Schedule, locale = "en-GB"): string {
  const ms = scheduledInstant(s);
  const when = new Intl.DateTimeFormat(locale, { timeZone: s.tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ms);
  return `${when} (${zoneCity(s.tz)})`;
}

/** A time of day in a zone: "15:10". */
export function formatTimeOfDay(ms: number, tz: string, locale = "en-GB"): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(ms);
}

/** The person's zone, as the runtime knows it (browsers: the device's setting). */
export function localTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return validTimeZone(tz) ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

/** Validates an incoming schedule ({at, tz}, or null to clear). Returns a message on failure. */
export function parseSchedule(v: unknown): { ok: true; value: Schedule | null } | { ok: false; message: string } {
  if (v === null) return { ok: true, value: null };
  const o = v as { at?: unknown; tz?: unknown };
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, message: "scheduledAt must be {at: \"YYYY-MM-DDTHH:MM\", tz: \"Area/City\"} or null" };
  if (!validLocalAt(o.at)) return { ok: false, message: "scheduledAt.at must be a local date and time, YYYY-MM-DDTHH:MM" };
  if (!validTimeZone(o.tz)) return { ok: false, message: "scheduledAt.tz must be an IANA time zone, e.g. Europe/Berlin" };
  return { ok: true, value: { at: o.at, tz: o.tz } };
}
