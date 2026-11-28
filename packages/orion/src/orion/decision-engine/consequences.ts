// What each option means against the facts the person stated: when it can take effect against their deadlines, and
// what it costs against their monthly margin. The parse model only reads the facts out of the question ("recruiting
// takes 2 to 3 months", "leaving in 6 weeks", "$45 an hour, 120 hours a month"); the arithmetic is here, so it is the
// same every time and can be checked line by line. Pure: no clock, no language, no randomness.

/** Days from now until something happens (a range when the person gave one: "2 to 3 months" → 60–90). */
export interface Span { minDays: number; maxDays: number }
export interface Deadline extends Span { label: string }

export type TimingIssue =
  /** The option takes effect after the deadline: `minDays`–`maxDays` late. `certain` when even its earliest start is late. */
  | { kind: "gap"; deadline: string; minDays: number; maxDays: number; certain: boolean }
  /** In time, but only just: `minDays`–`maxDays` left before the deadline once it takes effect, under half the time there is. */
  | { kind: "tight"; deadline: string; minDays: number; maxDays: number };

const valid = (s: Span | null | undefined): s is Span =>
  !!s && Number.isFinite(s.minDays) && Number.isFinite(s.maxDays) && s.minDays >= 0 && s.maxDays >= s.minDays;

/**
 * An option's lead time against each deadline, soonest deadline first. Late: its latest start is after the deadline's
 * earliest date. Tight: on time, but what is left after it starts is under half of the time until the deadline.
 */
export function timing(lead: Span | null | undefined, deadlines: readonly Deadline[]): TimingIssue[] {
  if (!valid(lead)) return [];
  const issues: TimingIssue[] = [];
  for (const d of [...deadlines].filter(valid).sort((a, b) => a.minDays - b.minDays)) {
    const late = lead.maxDays - d.minDays;
    if (late > 0) {
      issues.push({ kind: "gap", deadline: d.label, minDays: Math.max(0, lead.minDays - d.maxDays), maxDays: late, certain: lead.minDays > d.maxDays });
      continue;
    }
    const leftMin = d.minDays - lead.maxDays, leftMax = d.maxDays - lead.minDays;
    if (lead.maxDays > 0 && leftMin < d.minDays / 2) issues.push({ kind: "tight", deadline: d.label, minDays: leftMin, maxDays: leftMax });
  }
  return issues;
}

export interface MoneyFact {
  monthly: number;
  margin: number;
  /** Monthly cost as a share of the margin (Infinity when there is no margin to spend). */
  share: number;
  /** How much a month would have to come from reserves; 0 when it fits within the margin. */
  overBy: number;
}

/** A recurring cost against the monthly margin (revenue minus costs), when both are known. A zero cost says nothing. */
export function money(monthly: number | null | undefined, margin: number | null | undefined): MoneyFact | null {
  if (monthly == null || margin == null || !Number.isFinite(monthly) || !Number.isFinite(margin) || monthly <= 0) return null;
  // A negative margin is an existing deficit. Funding must cover that deficit
  // as well as the new cost; treating the margin as zero understates reserves.
  return { monthly, margin, share: margin > 0 ? monthly / margin : Infinity, overBy: Math.max(0, monthly - margin) };
}

export interface OptionFacts { id: string; lead?: Span | null; monthlyCost?: number | null; generated?: boolean }
export interface Consequence { id: string; timing: TimingIssue[]; money: MoneyFact | null }

/** Every option's timing issues and cost against the margin. Options with no stated facts come back empty. */
export function consequences(options: readonly OptionFacts[], deadlines: readonly Deadline[] = [], margin?: number | null): Consequence[] {
  return options.map((o) => ({ id: o.id, timing: timing(o.lead, deadlines), money: money(o.monthlyCost, margin) }));
}

export interface Bridge { slowId: string; fastId: string; deadline: string }

/**
 * Where one option misses a deadline and another can be in place before it, the quick one can bridge until the slow
 * one is ready. One bridge per slow option, for its soonest missed deadline. The bridge is one of the person's own
 * options (never a suggestion such as doing nothing), the best ranked of those that make the deadline when `ranked`
 * gives the order, else the quickest.
 */
export function bridges(options: readonly OptionFacts[], deadlines: readonly Deadline[], ranked: readonly string[] = []): Bridge[] {
  const place = (id: string) => { const i = ranked.indexOf(id); return i < 0 ? Infinity : i; };
  const out: Bridge[] = [];
  for (const slow of options) {
    const gap = timing(slow.lead, deadlines).find((i) => i.kind === "gap");
    const d = gap && deadlines.find((x) => x.label === gap.deadline);
    if (!d) continue;
    const fast = options.filter((o) => o.id !== slow.id && !o.generated && valid(o.lead) && o.lead.maxDays <= d.minDays)
      .sort((a, b) => place(a.id) - place(b.id) || a.lead!.maxDays - b.lead!.maxDays)[0];
    if (fast) out.push({ slowId: slow.id, fastId: fast.id, deadline: d.label });
  }
  return out;
}

/** Days as the largest whole unit that reads naturally: under 3 weeks in days, under 3 months in weeks, else months. */
export function durationUnit(days: number): { unit: "day" | "week" | "month"; n: number } {
  if (days < 21) return { unit: "day", n: Math.max(0, Math.round(days)) };
  if (days < 90) return { unit: "week", n: Math.round(days / 7) };
  return { unit: "month", n: Math.round(days / 30) };
}
