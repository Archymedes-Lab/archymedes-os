import type { DecisionFactor, DecisionOption, Outcome } from "../types";
export declare function normalizeWeights(factors: DecisionFactor[]): DecisionFactor[];
/** How much one "matters more" or "matters less" tap moves a factor's weight, before renormalising. */
export declare const NUDGE_STEP = 1.6;
/**
 * One factor made to matter more or less, the rest renormalised around it. Pure: the caller decides whether
 * the new weights are kept. Unknown ids, or a single factor, return the weights unchanged (normalised).
 */
export declare function nudgedWeights(factors: DecisionFactor[], factorId: string, direction: "more" | "less"): DecisionFactor[];
export declare function normalizeProbabilities(outcomes: Outcome[]): Outcome[];
export declare function utilityOfOutcome(outcome: Outcome, factors: DecisionFactor[], weightBy: Map<string, number>): number;
/** Expected utility on a roughly -10..+10 scale. */
export declare function expectedUtility(option: DecisionOption, factors: DecisionFactor[]): number;
export declare function validateOption(option: DecisionOption): void;
