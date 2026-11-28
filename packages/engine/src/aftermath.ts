import type { Outcome } from "./api-types";
import type { ComparisonMethod, ScenarioResult } from "./types";

/**
 * Aftermath: what a measured outcome says about the forecast behind it, and what
 * a workspace's history of outcomes says about its next forecast.
 *
 * The track record is the compounding asset. Every verified outcome makes the
 * next forecast more honest, and that history exists only in this workspace.
 */

/** How much each comparison method counts as evidence about forecast accuracy. */
export const EVIDENCE_WEIGHT: Record<ComparisonMethod, number> = { random_holdout: 1, matched_cohort: 0.75, pre_post: 0.4 };

/** Pseudo-count for shrinkage: with little history the adjustment stays close to no adjustment. */
export const PRIOR_STRENGTH = 3;

export type Landing = "below" | "within" | "above";

export interface Diagnosis {
  /** measured ÷ forecast expected revenue. Null when the forecast was not positive. */
  realization: number | null;
  /** The forecast scenario closest to what happened. */
  nearest: { key: string; label: string } | null;
  /** Whether the result fell inside the forecast's range of scenarios. */
  landing: Landing | null;
  /** True when the 95% interval of the measurement contains the forecast expected value. */
  forecastInsideInterval: boolean | null;
  tone: "good" | "warn" | "bad";
  headline: string;
  detail: string;
}

/** Compare one measured result with the forecast and its scenarios. Pure. */
export function diagnoseOutcome(input: {
  measuredMinor: number;
  predictedMinor: number | null;
  scenarios: Pick<ScenarioResult, "key" | "label" | "deltaRevenueMinor">[];
  ci95Total?: { lowMinor: number; highMinor: number } | null;
  method: ComparisonMethod;
}): Diagnosis {
  const { measuredMinor: m, predictedMinor: p, scenarios } = input;
  const realization = p !== null && p > 0 ? m / p : null;
  let nearest: Diagnosis["nearest"] = null;
  let landing: Landing | null = null;
  if (scenarios.length) {
    const sorted = [...scenarios].sort((a, b) => a.deltaRevenueMinor - b.deltaRevenueMinor);
    const best = sorted.reduce((acc, s) => (Math.abs(s.deltaRevenueMinor - m) < Math.abs(acc.deltaRevenueMinor - m) ? s : acc), sorted[0]);
    nearest = { key: best.key, label: best.label };
    landing = m < sorted[0].deltaRevenueMinor ? "below" : m > sorted[sorted.length - 1].deltaRevenueMinor ? "above" : "within";
  }
  const ci = input.ci95Total ?? null;
  const forecastInsideInterval = ci && p !== null ? p >= ci.lowMinor && p <= ci.highMinor : null;
  const pctOf = realization === null ? null : Math.round(realization * 100);
  const weak = input.method === "pre_post" ? " Before-and-after evidence is descriptive, so treat this as a hint, not proof." : "";
  let tone: Diagnosis["tone"];
  let headline: string;
  if (m <= 0) {
    tone = "bad";
    headline = "It did not pay off.";
  } else if (realization === null) {
    tone = "warn";
    headline = "It produced a gain, but there was no positive forecast to compare it with.";
  } else if (realization >= 0.85 && realization <= 1.25) {
    tone = "good";
    headline = `On forecast: ${pctOf}% of what Orion expected.`;
  } else if (realization > 1.25) {
    tone = "good";
    headline = `Better than forecast: ${pctOf}% of what Orion expected.`;
  } else {
    tone = realization >= 0.5 ? "warn" : "bad";
    headline = `Short of forecast: ${pctOf}% of what Orion expected.`;
  }
  const where =
    landing === "below"
      ? "The result fell below every scenario considered, so the downside was underestimated."
      : landing === "above"
        ? "The result beat every scenario considered, so the upside was underestimated."
        : nearest
          ? `The result was closest to the “${nearest.label}” scenario.`
          : "";
  const ciText = forecastInsideInterval === true ? " The forecast is inside the measurement's 95% interval, so the gap may be noise." : forecastInsideInterval === false ? " The forecast is outside the measurement's 95% interval, so the gap is unlikely to be noise." : "";
  return { realization, nearest, landing, forecastInsideInterval, tone, headline, detail: `${where}${ciText}${weak}`.trim() };
}

export interface TrackPair {
  decisionId: string;
  outcomeId: string;
  predictedMinor: number;
  measuredMinor: number;
  weight: number;
  goalMet: boolean;
  at: string;
}

export interface TrackRecord {
  /** Verified outcomes with a positive forecast. */
  n: number;
  /** Evidence-weighted count. */
  effectiveN: number;
  /** Evidence-weighted Σ measured ÷ Σ forecast. Null without history. */
  realization: number | null;
  /** Multiplier for a new forecast: realization shrunk toward 1 by how much evidence there is, clamped to [0, 2]. */
  adjustment: number;
  /** Share of verified outcomes that met their action target. */
  hitRate: number | null;
  bias: "optimistic" | "pessimistic" | "accurate" | "unknown";
  summary: string;
  pairs: TrackPair[];
}

/** The workspace's forecasting track record from its verified outcomes. Pure. */
export function trackRecord(outcomes: Pick<Outcome, "id" | "decisionId" | "status" | "predicted" | "measurement" | "goalMet" | "reviewedAt" | "createdAt">[]): TrackRecord {
  const pairs: TrackPair[] = outcomes
    .filter((o) => o.status === "verified" && o.predicted.evRevenueMinor !== null && o.predicted.evRevenueMinor > 0)
    .map((o) => ({ decisionId: o.decisionId, outcomeId: o.id, predictedMinor: o.predicted.evRevenueMinor!, measuredMinor: o.measurement.incrementalTotalMinor, weight: EVIDENCE_WEIGHT[o.measurement.method] ?? 0.4, goalMet: o.goalMet, at: o.reviewedAt ?? o.createdAt }))
    .sort((a, b) => a.at.localeCompare(b.at));
  const verified = outcomes.filter((o) => o.status === "verified");
  const hitRate = verified.length ? verified.filter((o) => o.goalMet).length / verified.length : null;
  if (!pairs.length) return { n: 0, effectiveN: 0, realization: null, adjustment: 1, hitRate, bias: "unknown", summary: "No verified outcomes yet. Each one you measure and review teaches Orion how far to trust your forecasts.", pairs };
  const effectiveN = pairs.reduce((s, x) => s + x.weight, 0);
  const realization = pairs.reduce((s, x) => s + x.weight * x.measuredMinor, 0) / pairs.reduce((s, x) => s + x.weight * x.predictedMinor, 0);
  const shrink = effectiveN / (effectiveN + PRIOR_STRENGTH);
  const adjustment = Math.min(2, Math.max(0, 1 + (realization - 1) * shrink));
  const bias = realization < 0.85 ? "optimistic" : realization > 1.15 ? "pessimistic" : "accurate";
  const r = Math.round(realization * 100);
  const summary =
    bias === "optimistic"
      ? `Past forecasts delivered ${r}% of what was expected, so new forecasts are scaled down to ${Math.round(adjustment * 100)}%.`
      : bias === "pessimistic"
        ? `Past forecasts delivered ${r}% of what was expected, so new forecasts are scaled up to ${Math.round(adjustment * 100)}%.`
        : `Past forecasts delivered ${r}% of what was expected: well calibrated.`;
  return { n: pairs.length, effectiveN, realization, adjustment, hitRate, bias, summary: `${summary} Based on ${pairs.length} verified outcome${pairs.length === 1 ? "" : "s"}.`, pairs };
}

/** Apply the track record to a forecast expected value. */
export function adjustForecast(evMinor: number, record: Pick<TrackRecord, "adjustment">): number {
  return Math.round(evMinor * record.adjustment);
}
