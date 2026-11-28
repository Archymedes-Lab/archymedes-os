/** zh is Mandarin in Simplified Chinese. */
export type Locale = "en" | "ko" | "ja" | "zh" | "de" | "fr" | "es";
/** Each language named in itself, in the order the picker shows them. */
export declare const LOCALES: {
    id: Locale;
    name: string;
    intl: string;
}[];
export declare const isLocale: (value: unknown) => value is Locale;
/** Chinese, Japanese and Korean: no letter case, so no uppercase labels or wide tracking, and lists join with commas. */
export declare const isCJK: (locale: Locale) => locale is "ko" | "ja" | "zh";
/** The language a BCP 47 tag ("pt-BR", "zh-Hant-TW", "de") maps to, if ORION speaks it. */
export declare function localeOfTag(tag: string | null | undefined): Locale | null;
/** Adds a dictionary loaded at run time (the web app's Korean, sent by the server). Existing entries are kept. */
export declare function registerDictionary(locale: Locale, dictionary: Record<string, string>): void;
/** Whether any strings are loaded for a language (always true outside the web app's browser bundle). */
export declare const hasDictionary: (locale: Locale) => boolean;
export declare const getLocale: () => Locale;
export declare function setLocale(locale: Locale): void;
export declare function onLocaleChange(listener: (locale: Locale) => void): () => void;
/** Runs `fn` with `locale` as the language. `fn` must be synchronous: the language is restored when it returns. */
export declare function withLocale<T>(locale: Locale, fn: () => T): T;
/**
 * The text in the current language. `{name}` placeholders are filled from `vars`. Write whole sentences, never
 * fragments glued together: word order differs between languages.
 */
export declare function t(english: string, vars?: Record<string, string | number>): string;
/** `t` in a named language, for code that must not depend on the current one (Next server components, the server). */
export declare function tIn(locale: Locale, english: string, vars?: Record<string, string | number>): string;
/**
 * Marks English text for translation without translating it yet: for tables and constants built when a module loads,
 * before anyone picks a language. Pass the value through `t()` where it is shown.
 */
export declare const msg: (english: string) => string;
/** A list read as one phrase: "a, b and c" / "a, b 및 c" / "a, b und c" / "a、b和c". */
export declare function listPhrase(items: string[], joiner?: "and" | "or"): string;
/** BCP 47 tag for dates and numbers. */
export declare const intlLocale: () => string;
