import { parseDate } from "./command";

/**
 * Reads free-text context the way a colleague would: who is involved, which dates,
 * amounts and percentages, which tasks and goals it touches, and whether it signals
 * a blocker, a risk, a customer, a decision or a win. Deterministic and local.
 */

export type Signal = "blocker" | "risk" | "customer" | "decision" | "win" | "deadline" | "cost";

export interface ContextFacts {
  people: { id: string; name: string }[];
  dates: { text: string; iso: string }[];
  amounts: { text: string; value: number; currency: string | null }[];
  percents: { text: string; value: number }[];
  tasks: { id: string; key: string }[];
  goals: { id: string; name: string }[];
  signals: Signal[];
  /** The phrase that reads as a blocker, if any: "waiting on legal review". */
  blocker: string | null;
}

export interface ContextSuggestion {
  kind: "block" | "due" | "assign" | "impact";
  label: string;
  value: string;
}

const SIGNALS: [Signal, RegExp][] = [
  ["blocker", /\b(blocked|blocking|waiting (on|for)|stuck|depends on|dependency|can'?t (start|proceed|continue)|no access|pending approval)\b/i],
  ["risk", /\b(risk|risky|churn|cancel(l?ing|led)?|unhappy|complain\w*|delay(ed)?|slip(ping|ped)?|behind|at risk|concern(ed)?|escalat\w+)\b/i],
  ["customer", /\b(customer|client|account|prospect|user|buyer|renewal)s?\b/i],
  ["decision", /\b(decid\w+|decision|approv\w+|agreed|sign(ed)?[- ]off|chose|go ahead)\b/i],
  ["win", /\b(won|win|signed|closed|launched|shipped|live|converted|upgraded|renewed|beat)\b/i],
  ["deadline", /\b(deadline|due|by (mon|tues|wednes|thurs|fri|satur|sun)day|end of (the )?(week|month|quarter)|eod|asap|urgent)\b/i],
  ["cost", /\b(cost|budget|spend|expensive|price|pricing|discount|invoice|saving|save)s?\b/i],
];
const CURRENCY: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", usd: "USD", eur: "EUR", gbp: "GBP", dollars: "USD", euros: "EUR", pounds: "GBP" };

export function extractContext(text: string, ctx: { now: string; members: { id: string; name: string }[]; tasks: { id: string; key: string; title: string }[]; goals: { id: string; name: string }[] }): ContextFacts {
  const low = text.toLowerCase();
  const people = ctx.members.filter((m) => m.name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && new RegExp(`\\b${w}\\b`).test(low)));
  const dates: ContextFacts["dates"] = [];
  const dateRe = /\b(today|tomorrow|next week|end of (?:the )?(?:week|month)|in \d+ (?:days?|weeks?)|(?:next |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b/gi;
  for (const m of text.matchAll(dateRe)) {
    const iso = parseDate(m[0], ctx.now);
    if (iso && !dates.some((d) => d.iso === iso)) dates.push({ text: m[0], iso });
  }
  const amounts: ContextFacts["amounts"] = [];
  for (const m of text.matchAll(/([$€£])\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|million|thousand)?\b|\b(\d[\d,]*(?:\.\d+)?)\s?(k|m|million|thousand)?\s?(usd|eur|gbp|dollars|euros|pounds)\b/gi)) {
    const num = parseFloat((m[2] ?? m[4]).replace(/,/g, ""));
    const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6 }[(m[3] ?? m[5] ?? "").toLowerCase()] ?? 1;
    amounts.push({ text: m[0].trim(), value: num * mult, currency: CURRENCY[(m[1] ?? m[6] ?? "").toLowerCase()] ?? null });
  }
  const percents = [...text.matchAll(/(-?\d+(?:\.\d+)?)\s?(%|percent)/gi)].map((m) => ({ text: m[0], value: parseFloat(m[1]) / 100 }));
  const tasks = ctx.tasks.filter((t) => new RegExp(`\\b${t.key.replace(/-0*/, "[- ]?0*")}\\b`, "i").test(text)).map((t) => ({ id: t.id, key: t.key }));
  const goals = ctx.goals.filter((g) => low.includes(g.name.toLowerCase())).map((g) => ({ id: g.id, name: g.name }));
  const signals = SIGNALS.filter(([, re]) => re.test(text)).map(([s]) => s);
  // Only the dependency itself ("waiting on legal review"): a blocker is visible to the team in plain text,
  // so names, amounts and the rest of the note stay in the sealed note.
  const bm = text.match(/\b((?:waiting (?:on|for)|blocked (?:on|by)|depends on|stuck on|no access to|pending)(?:\s+(?!(?:of|for|from|about|until|because|so|and|but|with|on|by|before|after|the\s+\$)\b)[a-z][a-z'-]*){1,4})/i);
  return { people: people.map((p) => ({ id: p.id, name: p.name })), dates, amounts, percents, tasks, goals, signals, blocker: bm ? bm[1].trim() : null };
}

/** One-click actions the context implies for a task, skipping what is already true. */
export function contextSuggestions(f: ContextFacts, task: { status: string; dueAt: string | null; ownerId: string | null; blockers: { text: string; resolvedAt: string | null }[] }): ContextSuggestion[] {
  const out: ContextSuggestion[] = [];
  const open = task.status !== "done" && task.status !== "dropped";
  if (!open) return out;
  if (f.blocker && !task.blockers.some((b) => !b.resolvedAt && b.text.toLowerCase() === f.blocker!.toLowerCase())) out.push({ kind: "block", label: `Add blocker: ${f.blocker}`, value: f.blocker[0].toUpperCase() + f.blocker.slice(1) });
  const due = f.signals.includes("deadline") ? f.dates[0] : undefined;
  if (due && due.iso.slice(0, 10) !== task.dueAt?.slice(0, 10)) out.push({ kind: "due", label: `Set due ${due.iso.slice(0, 10)} (${due.text})`, value: due.iso });
  if (f.people.length === 1 && !task.ownerId) out.push({ kind: "assign", label: `Assign to ${f.people[0].name}`, value: f.people[0].id });
  return out;
}
