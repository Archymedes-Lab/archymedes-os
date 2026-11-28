// The interface language. English is the source: every string is written in English in the code and wrapped in
// `t()`, and the English text is the key into the Korean dictionary. A string without a Korean entry shows in English,
// and tests/i18n.test.js fails, so nothing ships half-translated.
//
// Plain TypeScript, no React: the decision engine, the exports and the server use it too. The server answers many
// people at once, so it never relies on the current language; it wraps its synchronous engine calls in `withLocale`.
// Dictionaries are registered, not imported: each program's entry imports ./dictionaries.ts once (the API server, the
// Expo app, the web app's server modules, the test preload). The web app's browser bundle never does: it gets the one
// dictionary the visitor reads from the server, so nobody downloads ~90 KB per language they never use.

/** zh is Mandarin in Simplified Chinese. */
export type Locale = "en" | "ko" | "ja" | "zh" | "de" | "fr" | "es";
/** Each language named in itself, in the order the picker shows them. */
export const LOCALES: { id: Locale; name: string; intl: string }[] = [
  { id: "en", name: "English", intl: "en-GB" },
  { id: "ko", name: "한국어", intl: "ko-KR" },
  { id: "ja", name: "日本語", intl: "ja-JP" },
  { id: "zh", name: "简体中文", intl: "zh-CN" },
  { id: "de", name: "Deutsch", intl: "de-DE" },
  { id: "fr", name: "Français", intl: "fr-FR" },
  { id: "es", name: "Español", intl: "es-ES" },
];
const IDS = new Set<string>(LOCALES.map((l) => l.id));
export const isLocale = (value: unknown): value is Locale => typeof value === "string" && IDS.has(value);
/** Chinese, Japanese and Korean: no letter case, so no uppercase labels or wide tracking, and lists join with commas. */
export const isCJK = (locale: Locale) => locale === "ko" || locale === "ja" || locale === "zh";
/** The language a BCP 47 tag ("pt-BR", "zh-Hant-TW", "de") maps to, if ORION speaks it. */
export function localeOfTag(tag: string | null | undefined): Locale | null {
  const base = (tag ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(base) ? base : null;
}

const DICTIONARIES: Record<Locale, Record<string, string>> = { en: {}, ko: {}, ja: {}, zh: {}, de: {}, fr: {}, es: {} };

/** Adds a dictionary loaded at run time (the web app's Korean, sent by the server). Existing entries are kept. */
export function registerDictionary(locale: Locale, dictionary: Record<string, string>) {
  if (locale === "en") return;
  DICTIONARIES[locale] = { ...dictionary, ...DICTIONARIES[locale] };
}
/** Whether any strings are loaded for a language (always true outside the web app's browser bundle). */
export const hasDictionary = (locale: Locale) => locale === "en" || Object.keys(DICTIONARIES[locale]).length > 0;
const KEY = "orion.locale";

function stored(): Locale | null {
  try {
    const value = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    return isLocale(value) ? value : null;
  } catch { return null; }
}

/** First visit: the device's language if ORION speaks it, else English. */
function detected(): Locale {
  try {
    const languages = typeof navigator !== "undefined" ? [...(navigator.languages ?? []), navigator.language] : [];
    for (const l of languages) { const found = typeof l === "string" ? localeOfTag(l) : null; if (found) return found; }
  } catch { /* no navigator: native or server */ }
  try {
    const found = localeOfTag(Intl.DateTimeFormat().resolvedOptions().locale);
    if (found) return found;
  } catch { /* no Intl locale */ }
  return "en";
}

let current: Locale = typeof window !== "undefined" ? stored() ?? detected() : "en";
const listeners = new Set<(locale: Locale) => void>();

export const getLocale = (): Locale => current;

export function setLocale(locale: Locale) {
  if (locale === current) return;
  current = locale;
  try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, locale); } catch { /* this visit only */ }
  for (const listener of listeners) listener(locale);
}

export function onLocaleChange(listener: (locale: Locale) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Runs `fn` with `locale` as the language. `fn` must be synchronous: the language is restored when it returns. */
export function withLocale<T>(locale: Locale, fn: () => T): T {
  const before = current;
  current = locale;
  try { return fn(); } finally { current = before; }
}

/**
 * The text in the current language. `{name}` placeholders are filled from `vars`. Write whole sentences, never
 * fragments glued together: word order differs between languages.
 */
export function t(english: string, vars?: Record<string, string | number>): string {
  return tIn(current, english, vars);
}

/** `t` in a named language, for code that must not depend on the current one (Next server components, the server). */
export function tIn(locale: Locale, english: string, vars?: Record<string, string | number>): string {
  const text = locale === "en" ? english : DICTIONARIES[locale][english] ?? english;
  return vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match)) : text;
}

/**
 * Marks English text for translation without translating it yet: for tables and constants built when a module loads,
 * before anyone picks a language. Pass the value through `t()` where it is shown.
 */
export const msg = (english: string): string => english;

/** A list read as one phrase: "a, b and c" / "a, b 및 c" / "a, b und c" / "a、b和c". */
export function listPhrase(items: string[], joiner: "and" | "or" = "and"): string {
  if (items.length <= 1) return items.join("");
  if (current === "ko") return `${items.slice(0, -1).join(", ")} ${joiner === "and" ? "및" : "또는"} ${items[items.length - 1]}`;
  if (current === "en") return `${items.slice(0, -1).join(", ")} ${joiner} ${items[items.length - 1]}`;
  // Intl.ListFormat is everywhere ORION runs, but the Expo project's ES2020 lib doesn't declare it.
  const ListFormat = (Intl as unknown as { ListFormat?: new (locale: string, o: { type: string }) => { format(items: string[]): string } }).ListFormat;
  try { return ListFormat ? new ListFormat(intlLocale(), { type: joiner === "and" ? "conjunction" : "disjunction" }).format(items) : items.join(", "); }
  catch { return items.join(", "); }
}

/** BCP 47 tag for dates and numbers. */
export const intlLocale = (): string => LOCALES.find((l) => l.id === current)?.intl ?? "en-GB";
