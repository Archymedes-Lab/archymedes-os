/**
 * Every word a notification says, keyed by language. Adding a language is adding one entry to TEMPLATES (or loading
 * one from JSON with the same shape): no code changes. Dates, times, lists and money are formatted with Intl in the
 * entry's `locale` and the person's time zone, so only sentences live here.
 *
 * Placeholders are {name}. A value may be plural-aware: an object keyed by Intl.PluralRules categories (`other` is
 * required), chosen by the `n` variable. A key missing from a language falls back to English.
 */

export type Plural = { other: string } & Partial<Record<"zero" | "one" | "two" | "few" | "many", string>>;
export type Template = string | Plural;

export const TEMPLATE_KEYS = [
  "task.title",
  "task.starts",
  "task.goal",
  "task.doneWhen",
  "event.title",
  "event.starts",
  "event.with",
  "event.more",
  "brief.person",
  "brief.paid",
  "brief.messages",
  "brief.file",
  "brief.forecast",
  "brief.unknown",
  "over.title",
  "over.body",
  "start.title",
  "start.body",
  "digest.title",
  "digest.task",
  "digest.event",
  "untitled",
  "open",
  "footer",
  "test.title",
  "test.body",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface Language {
  /** BCP 47 locale for Intl formatting, e.g. "en-GB". */
  locale: string;
  strings: Partial<Record<TemplateKey, Template>>;
}

export const EN: Language = {
  locale: "en-GB",
  strings: {
    "task.title": "{time} · {title}",
    "task.starts": "{key} starts {when}.",
    "task.goal": "Goal: {goal}.",
    "task.doneWhen": "Done when: {list}.",
    "event.title": "{time} · {title}",
    "event.starts": "Meeting starts {when}.",
    "event.with": "With {people}.",
    "event.more": { one: "1 more", other: "{n} more" },
    "brief.person": "{name}: {facts}.",
    "brief.paid": { one: "paid once, {amount} on {date}", other: "paid {n} times, last {amount} on {date}" },
    "brief.messages": { one: "1 Slack message, {date}", other: "{n} Slack messages, latest {date}" },
    "brief.file": "document “{title}” ({date})",
    "brief.forecast": "Open forecast: {goal}, due {date}.",
    "brief.unknown": "Nothing in your vault about them yet.",
    "over.title": "Over your {estimate}-min estimate on {key}",
    "over.body": { one: "{title}: 1 minute so far.", other: "{title}: {elapsed} minutes so far." },
    "start.title": "Start {key} now?",
    "start.body": "{title} was scheduled for {time}. Start the timer when you begin.",
    "digest.title": { one: "Today: 1 thing scheduled", other: "Today: {n} things scheduled" },
    "digest.task": "{time} {key} {title}",
    "digest.event": "{time} {title}",
    untitled: "(no title)",
    open: "Open in Archymedes",
    footer: "Archymedes reminders. Change them in Settings → Notifications.",
    "test.title": "Notifications are on",
    "test.body": "Reminders for scheduled tasks and meetings will arrive here.",
  },
};

/** Ship English; other languages are data added beside it (es, fr, de, it, pt, zh, ja, ko, ms …). */
export const TEMPLATES: Record<string, Language> = { en: EN };

export function languageOf(lang: string | null | undefined, table: Record<string, Language> = TEMPLATES): Language {
  const l = (lang ?? "en").trim();
  return table[l] ?? table[l.toLowerCase()] ?? table[l.split(/[-_]/)[0].toLowerCase()] ?? EN;
}

/** Fills a template: `t(lang, "brief.paid", { n: 2, amount: "USD 4.00", date: "2 Dec" })`. */
export function fill(language: Language, key: TemplateKey, vars: Record<string, string | number> = {}): string {
  const tpl = language.strings[key] ?? EN.strings[key] ?? key;
  let s: string;
  if (typeof tpl === "string") s = tpl;
  else {
    const n = typeof vars.n === "number" ? vars.n : Number(vars.n ?? 0);
    const cat = new Intl.PluralRules(language.locale).select(n) as keyof Plural;
    s = tpl[cat] ?? tpl.other;
  }
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined ? m : String(vars[k])));
}
