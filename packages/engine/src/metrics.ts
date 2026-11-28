import type { MetricCalc, MetricFilter, MetricValue, SourceRow } from "./types";

export function ratio(numerator: number, denominator: number): MetricValue {
  if (denominator === 0) return { kind: "unknown", reason: "zero denominator: no qualifying records in the period" };
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return { kind: "unknown", reason: "non-finite input" };
  return { kind: "value", value: numerator / denominator };
}

function matches(row: SourceRow, filters: MetricFilter[]): boolean {
  for (const f of filters) if (row.fields[f.field] !== f.equals) return false;
  return true;
}

// Parsing a timestamp is the expensive part of a metric: a KPI scans the same rows
// for 27 weekly windows. Parse each row once; rows are immutable once imported.
const parsed = new WeakMap<SourceRow, number>();
export function rowTime(row: SourceRow): number {
  let t = parsed.get(row);
  if (t === undefined) {
    t = Date.parse(row.occurredAt);
    parsed.set(row, t);
  }
  return t;
}

/** One pass: count or sum the rows that match, refusing to add up different currencies. */
function aggregate(part: { kind: "sum" | "count"; field?: string; filters: MetricFilter[] }, rows: SourceRow[]): MetricValue {
  let count = 0;
  let sum = 0;
  let currency: string | null = null;
  let mixed: Set<string> | null = null;
  const amount = part.field === "amount" || part.field === undefined;
  for (const r of rows) {
    if (!matches(r, part.filters)) continue;
    count++;
    if (part.kind === "count") continue;
    if (currency === null) currency = r.currency;
    else if (r.currency !== currency) (mixed ??= new Set([currency])).add(r.currency);
    sum += amount ? r.amountMinor : Number(r.fields[part.field!] ?? 0);
  }
  if (part.kind === "count") return { kind: "value", value: count };
  if (mixed) return { kind: "unknown", reason: `mixed currencies (${[...mixed].join(", ")}): convert before summing` };
  return { kind: "value", value: sum };
}

/** Computes a metric over [start, end). Ratios with an empty denominator are unknown. */
export function computeMetric(calc: MetricCalc, rows: SourceRow[], window: { start: string; end: string }): MetricValue {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const scoped: SourceRow[] = [];
  for (const r of rows) {
    const t = rowTime(r);
    if (t >= start && t < end) scoped.push(r);
  }
  if (calc.kind !== "ratio") return aggregate(calc, scoped);
  const n = aggregate(calc.numerator, scoped);
  const d = aggregate(calc.denominator, scoped);
  if (n.kind === "unknown") return n;
  if (d.kind === "unknown") return d;
  return ratio(n.value, d.value);
}

export interface Freshness {
  state: "fresh" | "stale" | "never";
  ageHours: number | null;
}

export function freshness(lastSyncAt: string | null, now: string, thresholdHours: number): Freshness {
  if (!lastSyncAt) return { state: "never", ageHours: null };
  const ageHours = Math.round(((Date.parse(now) - Date.parse(lastSyncAt)) / 3_600_000) * 10) / 10;
  return { state: ageHours <= thresholdHours ? "fresh" : "stale", ageHours };
}
