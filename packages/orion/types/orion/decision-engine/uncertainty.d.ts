import type { DecisionFactor, DecisionOption, ScoredOption } from "../types";
/** Assumed impact spread, in -10..+10 units, at zero confidence. */
export declare const PRIOR_SPREAD = 4;
export interface UncertaintyBand {
    jev: number;
    low: number;
    high: number;
    width: number;
    confidence: number;
    /** Half-width contributed by outcome spread alone. */
    dispersion: number;
    /** Half-width contributed by not knowing. */
    ignorance: number;
}
/** Likely range for an option's JEV given outcome dispersion and confidence. */
export declare function uncertaintyBand(option: DecisionOption, factors: DecisionFactor[]): UncertaintyBand;
export declare function confidenceLabel(c: number): "Low" | "Medium" | "High";
/** Display range like "45–85%" for a single probability + confidence. */
export declare function probabilityRange(p: number, confidence: number): [number, number];
export declare function scoreAll(options: DecisionOption[], factors: DecisionFactor[]): ScoredOption[];
/** Re-weight an option's outcomes, preserving everything except probability. */
export declare function reweightOutcomes(option: DecisionOption, weights: number[]): DecisionOption;
