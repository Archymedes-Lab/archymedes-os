// Conservative arithmetic on quoted operands. No formula evaluation, currency
// conversion, inferred working hours, or interpretation of unquoted numbers.
export interface QuantityEvidence { amount: string; quote: string }
export interface MoneyEvidence extends QuantityEvidence { currency: string; period: 'hour' | 'month' | 'year' }
export interface CostBasis { rate: MoneyEvidence; hoursPerMonth: QuantityEvidence | null }
export interface MarginBasis { revenue: MoneyEvidence; expenses: MoneyEvidence }
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const PERIODS = {
  hour: /(?:\/\s*(?:h\b|hr\b|hour\b)|(?:per|an|each|every) hour\b|hourly\b|par heure\b|pro Stunde\b|por hora\b|時間あたり|時間当たり|시간당|每小时|每小時)/iu,
  month: /(?:\/\s*(?:mo\b|month\b)|(?:per|a|each|every) month\b|monthly\b|par mois\b|mensuell?e?s?\b|pro Monat\b|monatlich\b|por mes\b|al mes\b|mensuales?\b|月額|月あたり|月当たり|매월|매달|월별|월당|한 달에|每月)/iu,
  year: /(?:\/\s*(?:yr\b|year\b)|(?:per|a|each|every) year\b|annual(?:ly)?\b|par an\b|pro Jahr\b|jährlich\b|por año\b|al año\b|anuales?\b|年額|年間|연간|매년|每年)/iu,
};

function quotedNumber(e: QuantityEvidence, source: string): number | null {
  if (!e || typeof e.amount !== 'string' || typeof e.quote !== 'string' || !e.quote || !clean(source).includes(clean(e.quote))) return null;
  // Ambiguous thousands/decimal separators need clarification rather than a guess.
  if (!/^(?:0|[1-9]\d*)(?:[.,]\d{1,2})?$/.test(e.amount)) return null;
  const value = Number(e.amount.replace(',', '.'));
  if (!Number.isFinite(value) || value > 1e9) return null;
  const at = e.quote.indexOf(e.amount);
  if (at < 0 || /[\d.,]/u.test(e.quote[at - 1] ?? '') || /[\d.,]/u.test(e.quote[at + e.amount.length] ?? '')) return null;
  if (/[-−]\s*(?:(?:[$€£¥￥₩₹]|[A-Z]{3})\s*)?$/iu.test(e.quote.slice(0, at))) return null;
  if (/^\s*(?:[%٪]|percent\b|pour cent\b|Prozent\b)/iu.test(e.quote.slice(at + e.amount.length))) return null;
  // A quote containing a correction is not an unambiguous numerical operand.
  // The parser must cite the final quantity in its own contiguous quote.
  if (/\b(?:actually|sorry|correction|rather than|not)\b|eigentlich|en fait|en realidad|아니|不是|訂正/iu.test(e.quote)) return null;
  return value;
}

function currencyOf(quote: string): string | null {
  const codes = new Set(quote.toUpperCase().match(/\b(?:USD|EUR|GBP|CAD|AUD|JPY|CNY|EGP|INR|KRW)\b/gu) ?? []);
  if (/\beuros?\b|ユーロ|유로|欧元|歐元|يورو/iu.test(quote)) codes.add('EUR');
  if (/Canadian dollars?|dollars? canadiens?/iu.test(quote)) codes.add('CAD');
  if (/Australian dollars?|dollars? australiens?/iu.test(quote)) codes.add('AUD');
  if (/Egyptian pounds?/iu.test(quote)) codes.add('EGP');
  if (/\bpounds?\b|livres? sterling|英镑|英鎊|파운드/iu.test(quote) && !codes.has('EGP')) codes.add('GBP');
  if (/\byen\b|日本円|엔화/iu.test(quote)) codes.add('JPY');
  if (/\byuan\b|人民币|人民幣|위안/iu.test(quote)) codes.add('CNY');
  if (/\brupees?\b|루피/iu.test(quote)) codes.add('INR');
  if (/\bwon\b|원화/iu.test(quote)) codes.add('KRW');
  if (/\bdollars?\b|달러/iu.test(quote) && !['USD','CAD','AUD'].some(c => codes.has(c))) codes.add('USD');
  if (quote.includes('€')) codes.add('EUR');
  if (quote.includes('£')) codes.add('GBP');
  if (quote.includes('₩')) codes.add('KRW');
  if (quote.includes('₹')) codes.add('INR');
  if (quote.includes('¥') || quote.includes('￥')) {
    if (!codes.has('CNY')) codes.add('JPY');
  }
  if (quote.includes('$') && !['USD','CAD','AUD'].some(c => codes.has(c))) codes.add('USD');
  return codes.size === 1 ? [...codes][0] : null;
}

function moneyRate(e: MoneyEvidence, source: string): number | null {
  const value = quotedNumber(e, source);
  if (value === null || currencyOf(e.quote) !== e.currency) return null;
  // The currency must belong to this operand, not another number in the quote
  // ("45 hours for 100 EUR per month" is not a 45 EUR monthly rate).
  const token = '(?:USD|EUR|GBP|CAD|AUD|JPY|CNY|EGP|INR|KRW|[$€£¥￥₩₹]|Canadian dollars?|Australian dollars?|Egyptian pounds?|dollars? canadiens?|dollars? australiens?|livres? sterling|euros?|dollars?|pounds?|yen|yuan|rupees?|won|ユーロ|유로|欧元|歐元|يورو|英镑|英鎊|파운드|日本円|엔화|人民币|人民幣|위안|루피|원화|달러)';
  const at = e.quote.indexOf(e.amount);
  const before = e.quote.slice(0, at).match(new RegExp(`${token}\\s*$`, 'iu'))?.[0];
  const after = e.quote.slice(at + e.amount.length).match(new RegExp(`^\\s*${token}`, 'iu'))?.[0];
  if ((!before || currencyOf(before) !== e.currency) && (!after || currencyOf(after) !== e.currency)) return null;
  const periods = Object.entries(PERIODS).filter(([, pattern]) => pattern.test(e.quote)).map(([p]) => p);
  if (periods.length !== 1 || periods[0] !== e.period) return null;
  return value;
}

/** Return null when the units, currency, period or source cannot be verified. */
export function monthlyCostFromBasis(basis: CostBasis, source: string): { amount: number; currency: string } | null {
  if (!basis?.rate) return null;
  const rate = moneyRate(basis.rate, source);
  if (rate === null) return null;
  let amount: number;
  if (basis.rate.period === 'hour') {
    const hours = basis.hoursPerMonth && quotedNumber(basis.hoursPerMonth, source);
    if (hours == null || !/(?:hours?|heures?|Stunden|horas?|時間|시간|小时|小時)/iu.test(basis.hoursPerMonth!.quote) || !PERIODS.month.test(basis.hoursPerMonth!.quote)) return null;
    amount = rate * hours;
  } else {
    if (basis.hoursPerMonth != null) return null;
    amount = basis.rate.period === 'year' ? rate / 12 : rate;
  }
  return Number.isFinite(amount) && amount <= 1e9 ? { amount, currency: basis.rate.currency } : null;
}

export function monthlyMarginFromBasis(basis: MarginBasis, source: string): { amount: number; currency: string } | null {
  if (!basis?.revenue || !basis.expenses || basis.revenue.currency !== basis.expenses.currency) return null;
  const revenue = monthlyCostFromBasis({ rate: basis.revenue, hoursPerMonth: null }, source);
  const expenses = monthlyCostFromBasis({ rate: basis.expenses, hoursPerMonth: null }, source);
  if (!revenue || !expenses) return null;
  return { amount: revenue.amount - expenses.amount, currency: revenue.currency };
}
