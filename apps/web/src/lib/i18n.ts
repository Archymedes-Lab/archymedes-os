"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AgentLang } from "@archymedes/engine/agent/language";
import { de } from "./locales/de";
import { en, type Catalogue, type Key } from "./locales/en";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { it } from "./locales/it";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { ms } from "./locales/ms";
import { pt } from "./locales/pt";
import { ta } from "./locales/ta";
import { zh } from "./locales/zh";

/**
 * The interface language: a small, dependency-free layer. English (locales/en.ts) is the source; every other
 * catalogue is typed against it, so a missing key does not compile. The locale comes from the saved preference,
 * else the browser's languages, else English. It is a per-viewer setting kept in this browser, never workspace data.
 *
 * Translations are first drafts: have native speakers review them before marketing use.
 *
 * The same codes are the agent's reply languages (engine agent/language.ts): the browser sends the code, the
 * server picks the sentence.
 */

export type Locale = AgentLang;
export type { Key };

export interface LocaleInfo {
  id: Locale;
  /** The language named in itself, as the picker shows it. */
  name: string;
  /** BCP 47 tag for Intl (dates, numbers, money, plurals). */
  intl: string;
  /** Speech recognition and synthesis tags, best first. */
  speech: readonly string[];
}

export const LOCALES: readonly LocaleInfo[] = [
  { id: "en", name: "English", intl: "en-US", speech: ["en-US"] },
  { id: "es", name: "Español", intl: "es-ES", speech: ["es-ES"] },
  { id: "fr", name: "Français", intl: "fr-FR", speech: ["fr-FR"] },
  { id: "de", name: "Deutsch", intl: "de-DE", speech: ["de-DE"] },
  { id: "it", name: "Italiano", intl: "it-IT", speech: ["it-IT"] },
  { id: "pt", name: "Português", intl: "pt-BR", speech: ["pt-BR"] },
  { id: "zh", name: "简体中文", intl: "zh-CN", speech: ["zh-CN"] },
  { id: "ja", name: "日本語", intl: "ja-JP", speech: ["ja-JP"] },
  { id: "ko", name: "한국어", intl: "ko-KR", speech: ["ko-KR"] },
  { id: "ms", name: "Bahasa Melayu", intl: "ms-SG", speech: ["ms-SG", "ms-MY"] },
  { id: "ta", name: "தமிழ்", intl: "ta-SG", speech: ["ta-SG", "ta-IN"] },
];

export const CATALOGUES: Record<Locale, Catalogue> = { en, es, fr, de, it, pt, zh, ja, ko, ms, ta };

const INFO = Object.fromEntries(LOCALES.map((l) => [l.id, l])) as Record<Locale, LocaleInfo>;
export const localeInfo = (l: Locale) => INFO[l];
export const isLocale = (v: unknown): v is Locale => typeof v === "string" && Object.prototype.hasOwnProperty.call(INFO, v);

/** The first of the browser's languages we speak ("pt-BR" → pt, "zh-Hant-TW" → zh), or null. */
export function matchLocale(tags: readonly string[]): Locale | null {
  for (const tag of tags) {
    const base = (tag ?? "").trim().toLowerCase().split(/[-_]/)[0];
    if (isLocale(base)) return base;
  }
  return null;
}

/** Stored in the same shape as other UI preferences (lib/prefs.ts), so usePref("locale") reads it too. */
export const LOCALE_KEY = "archymedes.ui.locale";

function saved(): Locale | null {
  try {
    const raw = window.localStorage.getItem(LOCALE_KEY);
    const v = raw === null ? null : (JSON.parse(raw) as unknown);
    return isLocale(v) ? v : null;
  } catch {
    return null;
  }
}

export function detectLocale(): Locale {
  if (typeof window === "undefined") return "en";
  const nav = window.navigator;
  return saved() ?? matchLocale(nav?.languages?.length ? nav.languages : [nav?.language ?? ""]) ?? "en";
}

// ---- the locale store: one value for the page, shared by every component that reads it
let current: Locale | null = null;
const listeners = new Set<() => void>();

function applyHtmlLang(l: Locale) {
  if (typeof document !== "undefined") document.documentElement.lang = l;
}

export function getLocale(): Locale {
  if (typeof window === "undefined") return "en";
  if (current === null) {
    current = detectLocale();
    applyHtmlLang(current);
  }
  return current;
}

export function setLocale(l: Locale): void {
  if (!isLocale(l)) return;
  current = l;
  try {
    window.localStorage.setItem(LOCALE_KEY, JSON.stringify(l));
  } catch {
    /* private mode or blocked storage: the change still applies for this visit */
  }
  applyHtmlLang(l);
  for (const f of listeners) f();
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

// ---- translation
type Vars = Record<string, string | number>;
/** The base of every plural key: "today.tasks" for "today.tasks_one" / "today.tasks_other". */
type PluralOf<K> = K extends `${infer B}_one` ? B : never;
export type PluralBase = PluralOf<Key>;

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

export function translate(locale: Locale, key: Key, vars?: Vars): string {
  return fill(CATALOGUES[locale]?.[key] ?? en[key] ?? key, vars);
}

const pluralRules = new Map<string, Intl.PluralRules>();
export function translatePlural(locale: Locale, base: PluralBase, n: number, vars?: Vars): string {
  const tag = INFO[locale].intl;
  let r = pluralRules.get(tag);
  if (!r) pluralRules.set(tag, (r = new Intl.PluralRules(tag)));
  const form = r.select(n) === "one" ? "one" : "other";
  return translate(locale, `${base}_${form}` as Key, { n: formatNumber(n, locale), ...vars });
}

/** Outside React (class components, plain helpers): the current locale. Inside components prefer useT(). */
export const tr = (key: Key, vars?: Vars) => translate(getLocale(), key, vars);
export const trn = (base: PluralBase, n: number, vars?: Vars) => translatePlural(getLocale(), base, n, vars);

/** The current locale and its translator; re-renders when the locale changes and keeps `<html lang>` in step. */
export function useT() {
  const locale = useSyncExternalStore(subscribe, getLocale, () => "en" as Locale);
  useEffect(() => applyHtmlLang(locale), [locale]);
  return useMemo(
    () => ({
      locale,
      t: (key: Key, vars?: Vars) => translate(locale, key, vars),
      tn: (base: PluralBase, n: number, vars?: Vars) => translatePlural(locale, base, n, vars),
      setLocale,
    }),
    [locale],
  );
}

// ---- formatting with the reader's locale (and, for times, their own timezone)
const tagOf = (l: Locale = getLocale()) => INFO[l].intl;
/** English dates keep the product's day-month-year form ("5 Mar 2026"); other languages use their own. */
const dateTagOf = (l: Locale = getLocale()) => (l === "en" ? "en-GB" : INFO[l].intl);

export const formatNumber = (n: number, l?: Locale) => n.toLocaleString(tagOf(l));
export const moneyLocale = (l?: Locale) => tagOf(l);

export function formatPercent(p: number, digits = 0, l: Locale = getLocale()): string {
  if (l === "en") return `${(p * 100).toFixed(digits)}%`;
  return new Intl.NumberFormat(tagOf(l), { style: "percent", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(p);
}

export const formatDate = (iso: string, l?: Locale) => new Date(iso).toLocaleDateString(dateTagOf(l), { day: "numeric", month: "short", year: "numeric" });
export const formatDateShort = (iso: string, l?: Locale) => new Date(iso).toLocaleDateString(dateTagOf(l), { day: "numeric", month: "short" });

/** A moment as a time of day, in the reader's locale and timezone (or `timeZone` when given). */
export function formatTime(iso: string, opts: { timeZone?: string; locale?: Locale } = {}): string {
  return new Date(iso).toLocaleTimeString(tagOf(opts.locale), { hour: "numeric", minute: "2-digit", ...(opts.timeZone ? { timeZone: opts.timeZone } : {}) });
}

/** Minutes east of UTC that `timeZone` is at the instant `ms`. */
function zoneOffsetMinutes(timeZone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/**
 * The instant a wall-clock time ("09:30" on "2026-12-01") means in `timeZone`. Scheduled times of day are stored
 * as wall times in the workspace's timezone; this turns them into an instant the reader's clock can show.
 */
export function wallTimeToInstant(hhmm: string, day: string, timeZone: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const [y, mo, d] = day.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, m);
  let at = guess - zoneOffsetMinutes(timeZone, guess) * 60_000;
  // Once more, for days when the offset changes between the guess and the answer (daylight saving).
  at = guess - zoneOffsetMinutes(timeZone, at) * 60_000;
  return new Date(at);
}

/** "09:30" in the workspace's timezone, shown as the reader's own time of day in their locale ("3:30 AM", "15:30"). */
export function formatTimeOfDay(hhmm: string, opts: { day?: string; timeZone?: string; viewerTimeZone?: string; locale?: Locale } = {}): string {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return hhmm;
  const day = opts.day ?? new Date().toISOString().slice(0, 10);
  const instant = opts.timeZone ? wallTimeToInstant(hhmm, day, opts.timeZone) : new Date(`${day}T${hhmm.padStart(5, "0")}:00`);
  return formatTime(instant.toISOString(), { timeZone: opts.viewerTimeZone, locale: opts.locale });
}

const relCache = new Map<string, Intl.RelativeTimeFormat>();
/** "just now", "3 h ago", "2 d ago" in English; the locale's own relative time elsewhere. */
export function formatAgo(iso: string, now = Date.now(), l: Locale = getLocale()): string {
  const h = (now - Date.parse(iso)) / 3_600_000;
  if (l === "en") {
    if (h < 1) return "just now";
    if (h < 48) return `${Math.round(h)} h ago`;
    return `${Math.round(h / 24)} d ago`;
  }
  const tag = tagOf(l);
  let f = relCache.get(tag);
  if (!f) relCache.set(tag, (f = new Intl.RelativeTimeFormat(tag, { numeric: "auto", style: "short" })));
  if (h < 1) return f.format(0, "minute");
  if (h < 48) return f.format(-Math.round(h), "hour");
  return f.format(-Math.round(h / 24), "day");
}
