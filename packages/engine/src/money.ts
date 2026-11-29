import type { Money } from "./types";

/** ISO-4217-shaped code: three upper-case letters. */
export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code);
}

// Building an Intl.NumberFormat is far slower than using one, and these run once per
// imported row and for every money figure on screen, so each is built once and reused.
const digitsCache = new Map<string, number>();
const formatCache = new Map<string, Intl.NumberFormat>();

/** Minor-unit exponent for a currency (USD 2, RWF 0, …). */
export function minorDigits(currency: string): number {
  let d = digitsCache.get(currency);
  if (d === undefined) {
    try {
      d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      d = 2;
    }
    digitsCache.set(currency, d);
  }
  return d;
}

function moneyFormat(currency: string, compact: boolean, maxDigits: number, locale = "en-US"): Intl.NumberFormat {
  const key = `${locale}|${currency}|${compact ? 1 : 0}|${maxDigits}`;
  let f = formatCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, { style: "currency", currency, notation: compact ? "compact" : "standard", maximumFractionDigits: maxDigits, minimumFractionDigits: 0 });
    formatCache.set(key, f);
  }
  return f;
}

/**
 * Parses "12,000.50", "$1,234.5" or "-3000" into integer minor units using
 * string arithmetic, so 0.1 becomes exactly 10. Returns null for anything that
 * is not a plain decimal or has more fraction digits than the currency allows.
 */
export function parseMoneyToMinor(text: string, digits = 2): number | null {
  const cleaned = text.trim().replace(/[\s,$€£]/g, "").replace(/^\((.*)\)$/, "-$1");
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!m) return null;
  const [, sign, whole, frac = ""] = m;
  if (frac.length > digits) return null;
  const minor = Number(whole) * 10 ** digits + Number((frac + "0".repeat(digits)).slice(0, digits) || "0");
  if (!Number.isSafeInteger(minor)) return null;
  return sign === "-" ? -minor : minor;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new Error(`currency mismatch: ${a.currency} vs ${b.currency}`);
  return { currency: a.currency, minor: a.minor + b.minor };
}

/**
 * "$12,500", "−$1,800" (true minus sign), compact "$1.2M" when asked. `locale` (a BCP 47 tag such as "fr-FR")
 * formats for the reader: "12 500 $US"; without it the output is the en-US form, as before.
 */
export function formatMoney(minor: number, currency: string, opts: { compact?: boolean; signed?: boolean; locale?: string } = {}): string {
  const digits = minorDigits(currency);
  const major = Math.abs(minor) / 10 ** digits;
  // Cents only where they matter: small amounts that are not whole.
  const whole = Number.isInteger(major) || major >= 100;
  const body = moneyFormat(currency, !!opts.compact, opts.compact ? 1 : whole ? 0 : digits, opts.locale).format(major);
  if (minor < 0) return `−${body}`;
  if (opts.signed && minor > 0) return `+${body}`;
  return body;
}

export function formatPct(p: number | null, digits = 0): string {
  return p === null ? "—" : `${(p * 100).toFixed(digits)}%`;
}
