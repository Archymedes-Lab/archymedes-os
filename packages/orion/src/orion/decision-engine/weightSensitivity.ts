// Exact preference experiments. One factor takes a stated share; the others
// retain their relative importance. No estimates, outcomes or saved state change.
import type { DecisionFactor, DecisionOption } from "../types";
import { expectedUtility, normalizeWeights } from "./expectedValue";
import { impactOf } from "./sensitivity";

/** Set a normalised share, rather than a raw weight that normalisation changes again. */
export function withFactorShare(factors: DecisionFactor[], factorId: string, share: number): DecisionFactor[] {
  const base = normalizeWeights(factors);
  if (base.length < 2 || !Number.isFinite(share) || !base.some((f) => f.id === factorId)) return base;
  const selected = Math.max(0, Math.min(1, share));
  const otherTotal = base.filter((f) => f.id !== factorId).reduce((sum, f) => sum + f.weight, 0);
  return base.map((f) => ({ ...f, weight: f.id === factorId ? selected
    : (1 - selected) * (otherTotal > 0 ? f.weight / otherTotal : 1 / (base.length - 1)) }));
}

export interface WeightThreshold {
  factorId: string;
  label: string;
  currentShare: number;
  /** At this share the two options tie; crossing it changes their order. */
  targetShare: number;
  direction: "more" | "less";
}

/**
 * Solve D(s) = s * factorDifference + (1 - s) * otherDifference = 0.
 * Includes lowering a priority, and arbitrarily large increases that a fixed
 * number of nudges misses. Boundary-only ties cannot reverse the order.
 */
export function weightThresholds(leader: DecisionOption, challenger: DecisionOption, factors: DecisionFactor[]): WeightThreshold[] {
  const weights = normalizeWeights(factors);
  if (weights.length < 2 || expectedUtility(leader, weights) < expectedUtility(challenger, weights)) return [];
  return weights.flatMap((factor): WeightThreshold[] => {
    const difference = impactOf(leader, factor.id) - impactOf(challenger, factor.id);
    const others = withFactorShare(weights, factor.id, 0);
    const otherDifference = expectedUtility(leader, others) - expectedUtility(challenger, others);
    const slope = difference - otherDifference;
    if (Math.abs(slope) < 1e-12) return [];
    const targetShare = -otherDifference / slope;
    if (targetShare <= 0 || targetShare >= 1) return [];
    return [{ factorId: factor.id, label: factor.label, currentShare: factor.weight, targetShare,
      direction: slope < 0 ? "more" : "less" }];
  }).sort((a, b) => Math.abs(a.targetShare - a.currentShare) - Math.abs(b.targetShare - b.currentShare));
}
