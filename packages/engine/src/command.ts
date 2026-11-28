/**
 * Plain-language commands, typed or spoken: "mark CMP-4 done, proof: live on the
 * pricing page", "block the pricing FAQ waiting on legal", "assign task 5 to Casey",
 * "note CMP-5: customer wants annual pricing", "add task call top renewals for
 * Jordan due Friday impact 4".
 *
 * Deterministic and local: no model call, no cost, the same words always mean the
 * same thing, and every command is previewed before it runs.
 */

export interface CmdTask {
  id: string;
  key: string;
  title: string;
  status: string;
}
export interface CmdContext {
  now: string;
  tasks: CmdTask[];
  members: { id: string; name: string }[];
  goals: { id: string; name: string }[];
  pages: { id: string; label: string }[];
  meId: string;
  /** The task open on screen: what "it" and "this" refer to. */
  currentTaskId?: string | null;
}

export type Command =
  | { kind: "go"; page: string }
  | { kind: "open"; taskId: string }
  | { kind: "create"; title: string; ownerId: string | null; dueAt: string | null; impact: number | null; goalId: string | null; effortDays: number | null }
  | { kind: "status"; taskId: string; status: "todo" | "doing" }
  | { kind: "done"; taskId: string; evidence: string }
  | { kind: "block"; taskId: string; text: string }
  | { kind: "unblock"; taskId: string }
  | { kind: "assign"; taskId: string; ownerId: string }
  | { kind: "due"; taskId: string; dueAt: string }
  | { kind: "drop"; taskId: string; reason: string }
  | { kind: "note"; taskId: string; text: string }
  | { kind: "impact"; taskId: string; impact: number }
  | { kind: "syncContext" };

export type Parsed = { ok: true; command: Command; summary: string } | { ok: false; error: string };

const DAY = 86_400_000;
const NUM: Record<string, number> = { zero: 0, one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
/** Number words that are never ordinary words after "task". */
const KEY_WORDS = new Set(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"]);
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const STOP = new Set(["the", "a", "an", "to", "on", "of", "for", "and", "task", "is", "it", "as", "with", "in"]);

const clean = (s: string) => s.trim().replace(/^[\s,.:;—–-]+|[\s,.;—–-]+$/g, "");
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));

/** Parses "today", "tomorrow", "friday", "next week", "in 3 days", "dec 3", "3 december", "2026-12-03". */
export function parseDate(text: string, nowIso: string): string | null {
  const t = text.toLowerCase().trim();
  const now = new Date(nowIso);
  const at = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
  const plus = (n: number) => at(new Date(now.getTime() + n * DAY));
  let m: RegExpMatchArray | null;
  if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return at(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  if (/\btoday\b|\btonight\b|end of (the )?day/.test(t)) return plus(0);
  if (/\btomorrow\b/.test(t)) return plus(1);
  if (/\bnext week\b/.test(t)) return plus(7);
  if (/\bend of (the )?week\b/.test(t)) return plus((5 - now.getUTCDay() + 7) % 7 || 7);
  if (/\bend of (the )?month\b/.test(t)) return at(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)));
  if ((m = t.match(/\bin (\d+|[a-z]+) (day|week)s?\b/))) {
    const n = /\d/.test(m[1]) ? +m[1] : NUM[m[1]];
    if (n !== undefined) return plus(n * (m[2] === "week" ? 7 : 1));
  }
  const wd = WEEKDAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (wd >= 0) return plus(((wd - now.getUTCDay() + 7) % 7 || 7) + (/\bnext\b/.test(t) && (wd - now.getUTCDay() + 7) % 7 !== 0 ? 0 : 0));
  const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3));
  if ((m = t.match(/\b([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?\b/)) && mon(m[1]) >= 0) return roll(mon(m[1]), +m[2]);
  if ((m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9})\b/)) && mon(m[2]) >= 0) return roll(mon(m[2]), +m[1]);
  return null;
  function roll(month: number, day: number): string {
    let d = new Date(Date.UTC(now.getUTCFullYear(), month, day));
    if (d.getTime() < now.getTime() - DAY) d = new Date(Date.UTC(now.getUTCFullYear() + 1, month, day));
    return at(d);
  }
}

/** Finds the task a phrase refers to: its key (CMP-4, "task four"), "it"/"this", or words of its title. */
export function findTask(text: string, ctx: CmdContext): { task: CmdTask; matched: string } | null {
  const t = text.toLowerCase();
  // A key: "CMP-4", "cmp 4", "task four". Homophones of numbers (to, too, for) count only after "cmp".
  for (const key of t.matchAll(/\b(cmp|c m p|task|ticket|number|#)\s*[-#]?\s*(\d+|[a-z]+)\b/g)) {
    const word = key[2];
    const n = /\d/.test(word) ? +word : KEY_WORDS.has(word) || /^(cmp|c m p)$/.test(key[1]) ? NUM[word] : undefined;
    const task = n === undefined ? undefined : ctx.tasks.find((x) => +x.key.replace(/\D/g, "") === n);
    if (task) return { task, matched: key[0] };
  }
  // "this task", "it": the open task, after explicit keys, so "note CMP-5: it is live" still means CMP-5.
  if (ctx.currentTaskId && /\b(this task|this|it|that task)\b/.test(t)) {
    const task = ctx.tasks.find((x) => x.id === ctx.currentTaskId);
    if (task) return { task, matched: "" };
  }
  const said = new Set(words(t));
  let best: { task: CmdTask; score: number } | null = null;
  for (const task of ctx.tasks) {
    const tw = words(task.title);
    if (!tw.length) continue;
    const hit = tw.filter((w) => said.has(w)).length;
    const score = hit / tw.length + (task.status === "done" || task.status === "dropped" ? -0.2 : 0);
    if (hit >= Math.min(2, tw.length) && score >= 0.5 && (!best || score > best.score)) best = { task, score };
  }
  return best ? { task: best.task, matched: "" } : null;
}

function findMember(text: string, ctx: CmdContext): { id: string; name: string } | null {
  const t = text.toLowerCase().trim();
  if (/^(me|myself|i)$/.test(t)) return ctx.members.find((m) => m.id === ctx.meId) ?? null;
  return ctx.members.find((m) => m.name.toLowerCase() === t) ?? ctx.members.find((m) => t.split(/\s+/).some((w) => w.length > 1 && m.name.toLowerCase().split(/\s+/).includes(w))) ?? null;
}

/** Removes the task reference from a sentence, leaving the free text (reason, proof, note). */
function rest(text: string, found: { task: CmdTask; matched: string }, verb: RegExp): string {
  let r = text.replace(verb, " ");
  if (found.matched) r = r.replace(new RegExp(found.matched.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
  else r = r.replace(/\b(it|this task|this|that)\b/i, " ");
  return clean(r.replace(/\s+/g, " "));
}

export function parseCommand(input: string, ctx: CmdContext): Parsed {
  const text = clean(input.replace(/^(please|hey|ok|okay)\b[,\s]*/i, "").replace(/\s+/g, " "));
  const low = text.toLowerCase();
  if (!text) return { ok: false, error: "Type or say a command." };
  const ref = () => findTask(text, ctx);
  const label = (t: CmdTask) => `${t.key} “${t.title}”`;
  const need = (what: string): Parsed => ({ ok: false, error: `Which task should I ${what}? Say its key, like CMP-4, or words from its title.` });

  if (/^(sync|refresh|update|reload|pull)( the)?( shared)? (context|ctx|priorities)$/i.test(low)) return { ok: true, command: { kind: "syncContext" }, summary: "Read the shared context (ctx engine) now" };

  // Navigation: "go to compass", "open decisions", "show goals".
  const page = ctx.pages.find((p) => new RegExp(`^(go( to)?|open|show|switch to|take me to)\\s+(the\\s+)?${p.label.toLowerCase()}( page)?$`).test(low) || low === p.label.toLowerCase());
  if (page) return { ok: true, command: { kind: "go", page: page.id }, summary: `Go to ${page.label}` };

  // New task, with optional owner, due date, impact, effort and goal.
  let m = text.match(/^(?:add|create|new|make)(?: a)?(?: new)? (?:task|todo|to-do)\b[:\s]*(.+)$/i) ?? text.match(/^(?:remind me to|i need to|we need to) (.+)$/i);
  if (m) {
    let title = m[1];
    const o: { ownerId: string | null; dueAt: string | null; impact: number | null; effortDays: number | null; goalId: string | null } = { ownerId: /^(remind me|i need)/i.test(text) ? ctx.meId : null, dueAt: null, impact: null, effortDays: null, goalId: null };
    const take = (re: RegExp, fn: (mm: RegExpMatchArray) => boolean) => {
      const mm = title.match(re);
      if (mm && fn(mm)) title = title.replace(mm[0], " ");
    };
    take(/,?\s*\bimpact (?:of )?(\d|[a-z]+)\b/i, (mm) => ((o.impact = Math.min(5, Math.max(1, /\d/.test(mm[1]) ? +mm[1] : (NUM[mm[1].toLowerCase()] ?? 3)))), true));
    take(/,?\s*\b(\d+(?:\.\d+)?|[a-z]+|half a) (day|week)s?(?: of work| effort)?\b/i, (mm) => {
      const n = mm[1].toLowerCase() === "half a" ? 0.5 : /\d/.test(mm[1]) ? +mm[1] : NUM[mm[1].toLowerCase()];
      if (n === undefined || /^in /i.test(title.slice(Math.max(0, title.indexOf(mm[0]) - 3)))) return false;
      o.effortDays = n * (mm[2].toLowerCase() === "week" ? 5 : 1);
      return true;
    });
    take(/,?\s*\b(?:due|by|before)\s+((?:next |this )?[a-z0-9-]+(?: \d{1,2}(?:st|nd|rd|th)?)?|in \d+ (?:days?|weeks?)|end of (?:the )?(?:week|month))\b/i, (mm) => ((o.dueAt = parseDate(mm[1], ctx.now)), o.dueAt !== null));
    for (const g of ctx.goals)
      take(new RegExp(`,?\\s*\\b(?:for|on|towards?|goal)\\s+(?:the\\s+)?(?:goal\\s+)?["“]?${g.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["”]?`, "i"), () => ((o.goalId = g.id), true));
    take(/,?\s*\b(?:for|assign(?:ed)? to|owner|owned by|give (?:it )?to)\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?|me|myself)\b/, (mm) => {
      const who = findMember(mm[1], ctx);
      if (who) o.ownerId = who.id;
      return !!who;
    });
    title = clean(title.replace(/\s+/g, " "));
    if (!title) return { ok: false, error: "What is the task? Try: add task call the ten largest renewals." };
    title = title[0].toUpperCase() + title.slice(1);
    const who = ctx.members.find((x) => x.id === o.ownerId)?.name;
    const parts = [`Add task “${title}”`, who && `for ${who}`, o.dueAt && `due ${o.dueAt.slice(0, 10)}`, o.impact && `impact ${o.impact}/5`, o.effortDays && `${o.effortDays} day${o.effortDays === 1 ? "" : "s"}`, o.goalId && `on “${ctx.goals.find((g) => g.id === o.goalId)!.name}”`].filter(Boolean);
    return { ok: true, command: { kind: "create", title, ...o }, summary: parts.join(" · ") };
  }

  // Context: "note CMP-5: customer wants annual pricing", "add context to the pricing FAQ ...".
  if (/^(note|notes|context|comment|add (a )?(note|context|comment)( to| on)?|update)\b/i.test(text) || /\b(note|context)\s*:/i.test(text)) {
    const f = ref();
    if (!f) return need("add this note to");
    const note = rest(text, f, /^(note|notes|context|comment|add (a )?(note|context|comment)( to| on)?|update)\b|\b(note|context)\s*:/i);
    if (!note) return { ok: false, error: `What should the note on ${f.task.key} say?` };
    return { ok: true, command: { kind: "note", taskId: f.task.id, text: note }, summary: `Add context to ${label(f.task)}: “${note}”` };
  }

  // Done, with proof: "mark CMP-4 done, proof: live on /pricing", "finished the FAQ — it's live".
  if (/\b(done|complete|completed|finished|finish|shipped|delivered)\b/i.test(low) && !/\bnot (done|finished)\b/i.test(low)) {
    const f = ref();
    if (!f) return need("mark done");
    const split = text.split(/\b(?:proof|evidence|because|with)\b\s*[:,-]?\s*|[:—–]\s+|,\s+(?=it'?s|it is|see|link|live|published|sent)/i);
    const evidence = split.length > 1 ? clean(split.slice(1).join(" ")) : "";
    return evidence
      ? { ok: true, command: { kind: "done", taskId: f.task.id, evidence }, summary: `Mark ${label(f.task)} done · proof: “${evidence}”` }
      : { ok: false, error: `${f.task.key} needs proof of delivery. Add it after a colon, e.g. “mark ${f.task.key} done: live on the pricing page”.` };
  }

  if (/^(unblock|resolve|unblocked|clear (the )?blocker)/i.test(low) || /\b(is |are )?(no longer|not) blocked\b|\bunblocked\b/i.test(low)) {
    const f = ref();
    if (!f) return need("unblock");
    return { ok: true, command: { kind: "unblock", taskId: f.task.id }, summary: `Resolve the blockers on ${label(f.task)}` };
  }

  if ((m = text.match(/\b(?:block|blocked|stuck)\b(?:\s+(?:on|by|waiting (?:on|for)|because(?: of)?|due to))?/i))) {
    const f = ref();
    if (!f) return need("mark blocked");
    const why = clean(rest(text, f, /^(block|mark)\b|\b(is |are )?(blocked|stuck|block)\b(\s+(on|by|waiting (on|for)|because( of)?|due to))?|\bas\b/gi));
    if (!why) return { ok: false, error: `What is blocking ${f.task.key}?` };
    return { ok: true, command: { kind: "block", taskId: f.task.id, text: why[0].toUpperCase() + why.slice(1) }, summary: `Block ${label(f.task)}: “${why}”` };
  }

  if ((m = text.match(/^(?:drop|cancel|stop|kill|abandon)\b/i))) {
    const f = ref();
    if (!f) return need("drop");
    const why = rest(text, f, /^(drop|cancel|stop|kill|abandon)\b|\b(because|since|as|reason)\b\s*:?/gi);
    return { ok: true, command: { kind: "drop", taskId: f.task.id, reason: why || "Dropped by command" }, summary: `Drop ${label(f.task)}${why ? `: “${why}”` : ""}` };
  }

  if ((m = text.match(/\b(?:assign|give|reassign|hand|move)\b.*\bto\s+([A-Za-z]+(?: [A-Za-z]+)?)\s*$/i))) {
    const who = findMember(m[1], ctx);
    const f = ref();
    if (who && f) return { ok: true, command: { kind: "assign", taskId: f.task.id, ownerId: who.id }, summary: `Assign ${label(f.task)} to ${who.name}` };
    if (!who && !/\b(doing|progress|todo|to do|backlog)\b/i.test(m[1])) return { ok: false, error: `Who is “${m[1]}”? Use a team member's name.` };
  }

  if ((m = text.match(/\b(?:due|deadline|by)\b\s+(.+)$/i)) && /\b(due|deadline|move|set|push|change)\b/i.test(low)) {
    const f = ref();
    const d = parseDate(m[1], ctx.now);
    if (f && d) return { ok: true, command: { kind: "due", taskId: f.task.id, dueAt: d }, summary: `Set ${label(f.task)} due ${d.slice(0, 10)}` };
  }

  if (/\bimpact\b/i.test(text) && (m = text.match(/\b(?:to|is|at|=|impact)\s*([1-5]|one|two|three|four|five)\s*(?:\/\s*5|out of five)?\s*$/i))) {
    const f = ref();
    const n = /\d/.test(m[1]) ? +m[1] : NUM[m[1].toLowerCase()];
    if (f && n !== undefined) {
      const impact = Math.min(5, Math.max(1, n));
      return { ok: true, command: { kind: "impact", taskId: f.task.id, impact }, summary: `Set expected impact of ${label(f.task)} to ${impact}/5` };
    }
  }

  if (/^(start|begin|starting|working on|pick up|move .* to (doing|in progress))\b/i.test(low) || /\b(in progress|to doing)\b/i.test(low)) {
    const f = ref();
    if (!f) return need("start");
    return { ok: true, command: { kind: "status", taskId: f.task.id, status: "doing" }, summary: `Start ${label(f.task)}` };
  }
  if (/\b(back to|move .* to|reset) (to do|todo|backlog)\b|\bpause\b/i.test(low)) {
    const f = ref();
    if (!f) return need("move back to To do");
    return { ok: true, command: { kind: "status", taskId: f.task.id, status: "todo" }, summary: `Move ${label(f.task)} back to To do` };
  }

  if (/^(open|show|view|go to|find)\b/i.test(low)) {
    const f = ref();
    if (f) return { ok: true, command: { kind: "open", taskId: f.task.id }, summary: `Open ${label(f.task)}` };
  }
  return { ok: false, error: "I did not understand that. Try “add task …”, “mark CMP-4 done: proof”, “block CMP-3 waiting on legal”, “assign CMP-5 to Casey”, “note CMP-5: …” or “go to Compass”." };
}
