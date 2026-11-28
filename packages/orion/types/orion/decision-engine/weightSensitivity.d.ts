import type { DecisionFactor, DecisionOption } from "../types";
/** Set a normalised share, rather than a raw weight that normalisation changes again. */
export declare function withFactorShare(factors: DecisionFactor[], factorId: string, share: number): DecisionFactor[];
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
export declare function weightThresholds(leader: DecisionOption, challenger: DecisionOption, factors: DecisionFactor[]): WeightThreshold[];
