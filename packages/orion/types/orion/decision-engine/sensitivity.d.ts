import type { DecisionFactor, DecisionOption, FlipThreshold, SensitivityResult } from "../types";
/** A gap at or below this counts as a tie rather than a lead. */
export declare const TIE_GAP = 0.35;
/** Above this the lead survives any single-factor shock inside the model's range. */
export declare const STABLE_GAP = 1.2;
/** Expected impact of one option on one factor, in -10..+10 model units. */
export declare function impactOf(option: DecisionOption, factorId: string): number;
/**
 * Exact per-factor flip thresholds for the runner-up to overtake the leader.
 * Factors are ranked by how little change they need, i.e. the cheapest way to
 * change the answer.
 */
export declare function flipThresholds(leader: DecisionOption, runner: DecisionOption, factors: DecisionFactor[], gap: number): FlipThreshold[];
export declare function sensitivity(options: DecisionOption[], factors: DecisionFactor[]): SensitivityResult;
