import { parseDate } from "./command";
import { extractContext } from "./context";
import type { Signal } from "./context";
import type { ExampleIntervention } from "./templates";

/**
 * Decision intake, the Orion way: someone says what is on their mind, however
 * vaguely, and the engine works out what is being decided, what is at stake,
 * which goals, data, work, past results and lessons are involved, and the few
 * questions worth asking. Deterministic and local: no model call, no cost, the
 * same words give the same reading. It never invents numbers: anything it
 * cannot read becomes a question, not a guess.
 */

export interface IntakeGoal {
  id: string;
  name: string;
  metricName: string;
  status: "draft" | "active";
  pWin: number | null;
  direction: "increase" | "decrease";
  deadline: string | null;
}
export interface IntakeScope {
  now: string;
  currency: string;
  goals: IntakeGoal[];
  members: { id: string; name: string }[];
  tasks: { id: string; key: string; title: string; status: string }[];
  decisions: { id: string; title: string; hypothesis: string; state: string; objectiveId: string }[];
  /** Reviewed results, with what was learned. */
  outcomes: { decisionId: string; decisionTitle: string; goalMet: boolean; next: string | null; lesson: string | null; realization: number | null }[];
  playbook: ExampleIntervention[];
  interventionTargetMajor: number;
  shared: { priorities: { id: string; rank: number; title: string }[]; decisions: { id: string; title: string }[] } | null;
}
export interface IntakeAnswers {
  goalId?: string;
  amountMajor?: number;
  by?: string;
  /** Extra options the person named in answer to "what else could you do?" */
  options?: string[];
}

export type DecisionKind = "yes_no" | "choice" | "open";
export interface IntakeOption {
  name: string;
  source: "said" | "playbook" | "answer";
  hypothesis: string;
}
export interface IntakeQuestion {
  key: "goal" | "options" | "amount" | "by" | "reversibility";
  text: string;
  why: string;
}
export interface Understanding {
  text: string;
  kind: DecisionKind;
  title: string;
  options: IntakeOption[];
  goal: (IntakeGoal & { matched: "named" | "metric" | "answer" | "only goal" }) | null;
  direction: "increase" | "decrease" | null;
  money: { amountMajor: number; text: string; role: "cost" | "at stake" } | null;
  horizon: { by: string; days: number; text: string } | null;
  reversibility: "hard" | "easy" | "unknown";
  signals: Signal[];
  people: { id: string; name: string }[];
  stakes: { level: "high" | "medium" | "low"; reasons: string[] };
  connected: {
    tasks: { id: string; key: string; title: string }[];
    decisions: { id: string; title: string; state: string }[];
    lessons: { decisionId: string; title: string; text: string; goalMet: boolean }[];
    priorities: { rank: number; title: string }[];
    sharedDecisions: string[];
    playbook: string[];
  };
  questions: IntakeQuestion[];
  /** 0–1: how much of a decision could be read. */
  clarity: number;
  draft: { title: string; hypothesis: string; objectiveId: string | null; horizonDays: number; options: { name: string; hypothesis: string; costMajor: number | null }[] };
}

const DAY = 86_400_000;
const STOP = new Set(["the", "a", "an", "and", "or", "to", "of", "for", "on", "in", "with", "we", "our", "us", "i", "it", "is", "be", "should", "do", "does", "can", "could", "would", "will", "this", "that", "next", "more", "less", "than", "about", "maybe", "think", "thinking", "whether", "not", "if", "at", "by", "from", "new", "some", "any", "get", "go", "make", "really", "just", "also"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9%]+/).filter((w) => w.length > 2 && !STOP.has(w));
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
function overlap(a: string, b: string): number {
  const bw = new Set(words(b).map(stem));
  return [...new Set(words(a).map(stem))].filter((w) => bw.has(w)).length;
}

/** Everyday words for what a metric measures. */
const THEMES: { theme: string; words: RegExp }[] = [
  { theme: "revenue", words: /\b(revenues?|sales|mrr|arr|income|billing|bookings|upsells?|prices?|pricing|deals?|sell\w*|plans?|subscriptions?)\b/i },
  { theme: "retention", words: /\b(churn|cancel\w*|retention|renewal\w*|retain|keep customers|downgrade\w*)\b/i },
  { theme: "conversion", words: /\b(conversion|convert\w*|trial\w*|sign ?ups?|activation|onboard\w*|funnel)\b/i },
  { theme: "cost", words: /\b(cost\w*|spend\w*|expense\w*|budget|margin|burn|cheaper|save|saving\w*|overhead)\b/i },
  { theme: "pipeline", words: /\b(pipeline|leads?|prospects?|outbound|inbound|demand)\b/i },
  { theme: "invoices", words: /\b(invoices?|orders?|transactions?|customers?)\b/i },
];
const theme = (s: string) => THEMES.filter((t) => t.words.test(s)).map((t) => t.theme);

const HARD = /\b(hire|hiring|fire|layoff\w*|contract\w*|annual|sign\w*|acquir\w*|lease|rebrand\w*|migrat\w*|shut ?down|discontinu\w*|raise prices?|price increase|public launch|exclusive|equity|loan)\b/i;
const EASY = /\b(test\w*|pilot\w*|trial|experiment\w*|try|a\/b|small|temporar\w*|prototype|reversible|one month)\b/i;

/** Strips the hedging around a decision: "I'm not sure if we should maybe…" → the decision itself. */
function core(text: string): string {
  // Hedges stack ("I'm not sure if we should maybe…"): strip until nothing more comes off.
  let prev = "";
  let c = text;
  while (c !== prev) {
    prev = c;
    c = strip(c);
  }
  return c;
}

function strip(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(hey|so|ok|okay|hmm|um)[,\s]+/i, "")
    .replace(/^(i'?m|we'?re)\s+(not sure|wondering|thinking about|considering|debating)\s+(if|whether|about)?\s*/i, "")
    .replace(/^(i|we)\s+(need|have|want)\s+to\s+decide\s+(if|whether|on|about)?\s*/i, "")
    .replace(/^(thinking about|considering|debating|deciding)\s+(if|whether)?\s*/i, "")
    .replace(/^(not sure|unsure|wondering|curious|undecided)\s+(if|whether|about)\s+/i, "")
    .replace(/^(should|shall|do|can|could|would)\s+(we|i)\s+(maybe\s+)?/i, "")
    .replace(/^(we|i)\s+(should|could|might|may|need to|want to|ought to)\s+/i, "")
    .replace(/^(is it worth|would it be worth)\s+/i, "")
    .replace(/^whether\s+(to\s+|we\s+should\s+)?/i, "")
    .replace(/^maybe\s+/i, "")
    .replace(/[?.!\s]+$/, "");
}

function splitOptions(c: string): string[] | null {
  const between = c.match(/^(?:choose |pick |decide )?between (.+?) and (.+)$/i);
  if (between) return [between[1], between[2]];
  const parts = c
    .split(/\s*(?:,?\s+or\s+|\s+vs\.?\s+|\s+versus\s+|\s+instead of\s+)\s*/i)
    .map((s) => s.trim().replace(/^(to|we|should we)\s+/i, ""))
    .filter((s) => s.length > 1);
  if (parts.length < 2) return null;
  // "raise prices or not" is a yes/no, not a choice.
  if (parts.length === 2 && /^(not|no|don'?t|nothing|keep (it|things) (as is|the same)|stay put)$/i.test(parts[1])) return null;
  return parts.slice(0, 4);
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The action itself: money, dates and hedges said around it move to their own fields. */
function bare(s: string): string {
  let prev = "";
  let c = s;
  while (c !== prev) {
    prev = c;
    c = c
      .replace(/[,;(]?\s*(?:maybe|about|around|roughly|approx\.?|~)?\s*[$€£]\s?\d[\d,.]*\s?(?:k|m|million|thousand)?\b(?:\s*(?:at stake|budget|cost|in spend|a month|per month|\/mo))?\)?\s*$/i, "")
      .replace(/[,;(]?\s*(?:maybe|about|around|roughly)?\s*\d[\d,.]*\s?(?:k|m)?\s*(?:usd|eur|gbp|dollars|euros|pounds)\b\)?\s*$/i, "")
      .replace(/[,;]?\s*(?:this|next|by (?:the )?end of(?: the)?|end of(?: the)?) (?:quarter|month|week|year)\s*$/i, "")
      .replace(/[,;]?\s*(?:by|before|within|in) (?:\d+|a|one|two|three|six) (?:days?|weeks?|months?)\s*$/i, "")
      .replace(/[,;]?\s*by (?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|[a-z]{3,9} \d{1,2})\s*$/i, "")
      .replace(/[,;]?\s*(?:at stake|or so|i think|i guess|maybe)\s*$/i, "")
      .trim();
  }
  return c || s;
}

export function understand(input: string, scope: IntakeScope, answers: IntakeAnswers = {}): Understanding {
  const text = input.trim().slice(0, 2000);
  const c = core(text);
  const now = Date.parse(scope.now);
  const facts = extractContext(text, { now: scope.now, members: scope.members, tasks: scope.tasks, goals: scope.goals });

  // What kind of decision, and the options it names.
  const split = splitOptions(bare(c))?.map(bare) ?? null;
  const openProblem = /^(how (do|can|should) (we|i)|what (do|should|can) (we|i) do|what to do|fix|improve|reduce|increase|grow|our .+ (is|are) (dropping|falling|down|flat|stuck|low|high))/i.test(c) || /\b(is|are) (dropping|falling|down|flat|stuck|too low|too high)\b/i.test(c);
  const kind: DecisionKind = split ? "choice" : openProblem ? "open" : "yes_no";
  const options: IntakeOption[] = split ? split.map((s) => ({ name: cap(s), source: "said" as const, hypothesis: "" })) : kind === "yes_no" && c ? [{ name: cap(bare(c)), source: "said", hypothesis: "" }] : [];
  for (const o of answers.options ?? []) if (o.trim() && options.length < 6) options.push({ name: cap(o.trim()), source: "answer", hypothesis: "" });

  // Which goal it moves: by name, by what the metric measures, by answer, or the only one there is.
  const themes = theme(text);
  const active = scope.goals.filter((g) => g.status === "active");
  let goal: Understanding["goal"] = null;
  const chosen = answers.goalId ? scope.goals.find((g) => g.id === answers.goalId) : undefined;
  if (chosen) goal = { ...chosen, matched: "answer" };
  else {
    const named = scope.goals.map((g) => ({ g, n: overlap(text, g.name) })).sort((a, b) => b.n - a.n)[0];
    if (named && named.n >= 2) goal = { ...named.g, matched: "named" };
    else {
      const byMetric = scope.goals.find((g) => themes.some((t) => theme(`${g.name} ${g.metricName}`).includes(t)));
      if (byMetric) goal = { ...byMetric, matched: "metric" };
      else if (active.length === 1 && (themes.length > 0 || kind !== "yes_no")) goal = { ...active[0], matched: "only goal" };
    }
  }
  const direction = /\b(increase|grow|raise|boost|lift|more|improve|expand|up)\b/i.test(text) ? "increase" : /\b(reduce|cut|lower|decrease|less|fewer|shrink|down)\b/i.test(text) ? "decrease" : null;

  // Money: what it costs, or what is at stake.
  const amt = answers.amountMajor !== undefined ? { value: answers.amountMajor, text: `${answers.amountMajor}` } : facts.amounts[0];
  const money = amt ? { amountMajor: amt.value, text: amt.text, role: (answers.amountMajor !== undefined || /\b(cost|spend|budget|invest|pay|hire|price of|for)\b/i.test(text) ? "cost" : "at stake") as "cost" | "at stake" } : null;

  // When it should show results.
  let horizon: Understanding["horizon"] = null;
  const byIso = answers.by ? parseDate(answers.by, scope.now) : facts.dates[0]?.iso;
  const quarter = /\b(this|end of( the)?) quarter\b/i.test(text);
  const months = text.match(/\bin (\d+|a|one|two|three|six) months?\b/i);
  if (byIso) horizon = { by: byIso, days: Math.max(1, Math.round((Date.parse(byIso) - now) / DAY)), text: answers.by ?? facts.dates[0].text };
  else if (quarter) {
    const d = new Date(now);
    const end = new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3 + 3, 0));
    horizon = { by: end.toISOString(), days: Math.max(1, Math.round((end.getTime() - now) / DAY)), text: "this quarter" };
  } else if (months) {
    const n = { a: 1, one: 1, two: 2, three: 3, six: 6 }[months[1].toLowerCase() as "a"] ?? Number(months[1]);
    horizon = { by: new Date(now + n * 30 * DAY).toISOString(), days: n * 30, text: months[0] };
  }

  const reversibility: Understanding["reversibility"] = HARD.test(text) ? "hard" : EASY.test(text) ? "easy" : "unknown";

  // What it connects to.
  const related = (title: string) => overlap(text, title) >= 2 || (goal !== null && overlap(title, goal.name) >= 2 && overlap(text, title) >= 1);
  const decisions = scope.decisions.filter((d) => related(`${d.title} ${d.hypothesis}`) || (goal && d.objectiveId === goal.id && overlap(text, d.title) >= 1)).slice(0, 4);
  const lessons = scope.outcomes
    .filter((o) => (o.lesson || o.next) && (decisions.some((d) => d.id === o.decisionId) || overlap(text, o.decisionTitle) >= 1))
    .slice(0, 3)
    .map((o) => ({ decisionId: o.decisionId, title: o.decisionTitle, goalMet: o.goalMet, text: [o.lesson, o.next && `next: ${o.next}`, o.realization != null ? `delivered ${Math.round(o.realization * 100)}% of forecast` : null].filter(Boolean).join(" · ") }));
  const tasks = scope.tasks.filter((t) => t.status !== "done" && t.status !== "dropped" && overlap(text, t.title) >= 2).slice(0, 4).map((t) => ({ id: t.id, key: t.key, title: t.title }));
  const priorities = (scope.shared?.priorities ?? []).filter((p) => overlap(text, p.title) >= 2).map((p) => ({ rank: p.rank, title: p.title }));
  const sharedDecisions = (scope.shared?.decisions ?? []).filter((d) => overlap(text, d.title) >= 2).map((d) => d.title);
  const playbook = scope.playbook.filter((e) => overlap(text, `${e.name} ${e.hypothesis}`) >= 1 || themes.some((t) => theme(`${e.name} ${e.hypothesis}`).includes(t)));
  if (kind === "open" && options.length < 2)
    for (const e of playbook.slice(0, 3 - options.length)) if (!options.some((o) => overlap(o.name, e.name) >= 2)) options.push({ name: e.name, source: "playbook", hypothesis: e.hypothesis });

  // How much is at stake, and why.
  const reasons: string[] = [];
  let points = 0;
  if (money && money.amountMajor >= scope.interventionTargetMajor) (points += 2, reasons.push(`${money.text} is a large commitment for this business`));
  else if (money && money.amountMajor >= scope.interventionTargetMajor * 0.3) (points += 1, reasons.push(`${money.text} is a meaningful amount`));
  if (goal?.pWin != null && goal.pWin < 0.5) (points += 1, reasons.push(`“${goal.name}” is at risk (${Math.round(goal.pWin * 100)}% chance)`));
  if (reversibility === "hard") (points += 1, reasons.push("hard to undo once done"));
  if (facts.signals.includes("risk")) (points += 1, reasons.push("the wording signals risk"));
  if (facts.signals.includes("customer")) reasons.push("customers are affected");
  if (reversibility === "easy") reasons.push("easy to reverse: a test or pilot");
  const level = points >= 3 ? "high" : points >= 1 ? "medium" : "low";

  // The few questions worth asking, most decisive first (Orion: 0–3, fewer when little is at stake).
  const qs: IntakeQuestion[] = [];
  if (!goal || goal.matched === "only goal") qs.push({ key: "goal", text: "Which goal does this move?", why: goal ? `Assumed “${goal.name}”, the only active goal.` : "Without a goal there is nothing to measure it against." });
  if (options.length < (kind === "choice" ? 2 : 1) || (kind === "open" && options.every((o) => o.source === "playbook"))) qs.push({ key: "options", text: "What options are you weighing?", why: "Orion compares options against doing nothing; name at least one." });
  if (!money && level !== "low") qs.push({ key: "amount", text: "Roughly what would it cost?", why: "Cost decides whether the expected gain is worth it." });
  if (!horizon) qs.push({ key: "by", text: "By when should it show results?", why: "Sets the measurement window and the deadline for proof." });
  if (reversibility === "unknown" && level === "high") qs.push({ key: "reversibility", text: "Could you undo it easily if it goes wrong?", why: "Hard-to-reverse choices deserve a pilot first." });
  const questions = qs.slice(0, level === "low" ? 1 : 3);

  const clarity = Math.min(1, 0.15 + (goal && goal.matched !== "only goal" ? 0.25 : goal ? 0.1 : 0) + (options.length ? 0.2 : 0) + (money ? 0.15 : 0) + (horizon ? 0.15 : 0) + (reversibility !== "unknown" ? 0.05 : 0) + (decisions.length || lessons.length || tasks.length ? 0.05 : 0));

  const action = bare(c).replace(/^(to )/i, "");
  const title = !c ? "" : kind === "choice" ? cap(`${options.filter((o) => o.source === "said").map((o) => o.name.charAt(0).toLowerCase() + o.name.slice(1)).join(" or ")}?`) : kind === "yes_no" ? `Should we ${action}?` : cap(`${action}: which option?`);
  const metric = goal ? goal.metricName.toLowerCase() : "the result";
  const dir = direction ?? goal?.direction ?? "increase";
  const by = horizon ? ` within ${horizon.days} days` : "";
  const hypothesis = options[0] ? `If we ${options[0].name.charAt(0).toLowerCase()}${options[0].name.slice(1)}, ${metric} will ${dir === "increase" ? "rise" : "fall"}${by}.` : "";

  return {
    text,
    kind,
    title,
    options,
    goal,
    direction,
    money,
    horizon,
    reversibility,
    signals: facts.signals,
    people: facts.people,
    stakes: { level, reasons },
    connected: { tasks, decisions: decisions.map((d) => ({ id: d.id, title: d.title, state: d.state })), lessons, priorities, sharedDecisions, playbook: playbook.map((e) => e.name) },
    questions,
    clarity: Math.round(clarity * 100) / 100,
    draft: {
      title: title.slice(0, 200),
      hypothesis,
      objectiveId: goal?.id ?? null,
      horizonDays: horizon ? Math.min(365, Math.max(7, horizon.days)) : 90,
      options: options.map((o) => ({ name: o.name.slice(0, 120), hypothesis: o.hypothesis, costMajor: options.length === 1 && money?.role === "cost" ? money.amountMajor : null })),
    },
  };
}
