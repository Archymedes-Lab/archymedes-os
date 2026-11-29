/**
 * Wall-clock time in a named time zone, on Intl only (Workers, Bun, browsers). A scheduled item is stored as the
 * local date-time the person chose plus their IANA zone ({at: "2026-12-02T14:30", tz: "Asia/Singapore"}), and
 * turned into an instant only when it is needed, so a change in a zone's rules can never move what they meant.
 *
 * DST: a local time that does not exist (the spring-forward gap) resolves to the instant just after the gap, as
 * calendars do; a local time that happens twice (fall back) resolves to the first one.
 */

export const LOCAL_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
export const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const dtf = new Map<string, Intl.DateTimeFormat>();
function parts(tz: string): Intl.DateTimeFormat {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
    dtf.set(tz, f);
  }
  return f;
}

/** Whether `tz` is an IANA zone this runtime knows (UTC included). */
export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length < 1 || tz.length > 64 || !/^[A-Za-z][\w+\-/]*$/.test(tz)) return false;
  try {
    parts(tz);
    return true;
  } catch {
    return false;
  }
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday. */
  weekday: number;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The wall-clock reading in `tz` at instant `ms`. */
export function localParts(ms: number, tz: string): LocalParts {
  const o: Record<string, string> = {};
  for (const p of parts(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { year: +o.year, month: +o.month, day: +o.day, hour: +o.hour % 24, minute: +o.minute, second: +o.second, weekday: WD.indexOf(o.weekday) };
}

/** Offset of `tz` from UTC at instant `ms`, in milliseconds (east positive). */
export function offsetMs(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** A valid local date-time "YYYY-MM-DDTHH:MM" (a real calendar day, 00:00-23:59). */
export function validLocalAt(at: unknown): at is string {
  if (typeof at !== "string") return false;
  const m = LOCAL_AT.exec(at);
  if (!m) return false;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2200 && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d && h < 24 && mi < 60;
}

/** The instant (ms) a local "YYYY-MM-DDTHH:MM" in `tz` names. */
export function zonedToUtc(at: string, tz: string): number {
  const m = LOCAL_AT.exec(at);
  if (!m) throw new Error(`Not a local date-time: ${at}`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Two candidates, one per offset seen around the wall time; keep the earliest that reads back as the wall time.
  const o1 = offsetMs(wall - 86_400_000 / 2, tz);
  const o2 = offsetMs(wall + 86_400_000 / 2, tz);
  const candidates = [...new Set([wall - o1, wall - o2])].sort((a, b) => a - b);
  for (const c of candidates) if (c + offsetMs(c, tz) === wall) return c;
  // In a gap: the wall time does not exist. Move forward by the size of the jump.
  return wall - Math.min(o1, o2);
}

/** "YYYY-MM-DD" in `tz` at instant `ms`. */
export function localDay(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Minutes since local midnight in `tz` at instant `ms`. */
export function localMinutes(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return p.hour * 60 + p.minute;
}

export const hhmmToMinutes = (s: string): number => {
  const m = HH_MM.exec(s);
  if (!m) throw new Error(`Not HH:MM: ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

/** The next instant at or after `fromMs` whose local clock in `tz` reads `hhmm` (DST-safe). */
export function nextLocalTime(fromMs: number, hhmm: string, tz: string): number {
  for (let i = 0; i < 3; i++) {
    const day = localDay(fromMs + i * 86_400_000, tz);
    const t = zonedToUtc(`${day}T${hhmm}`, tz);
    if (t >= fromMs) return t;
  }
  return zonedToUtc(`${localDay(fromMs + 3 * 86_400_000, tz)}T${hhmm}`, tz);
}

/** A readable place name for a zone: "Asia/Singapore" → "Singapore", "America/New_York" → "New York". */
export function zoneCity(tz: string): string {
  if (tz === "UTC" || tz === "Etc/UTC") return "UTC";
  return (tz.split("/").pop() ?? tz).replace(/_/g, " ");
}
