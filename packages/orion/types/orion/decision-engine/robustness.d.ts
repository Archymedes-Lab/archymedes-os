import type { DecisionOption, DecisionFactor, ScoredOption, SensitivityResult, Assumption, RobustnessLevel } from "../types";
export interface RobustnessResult {
    level: RobustnessLevel;
    /** Human-readable summary */
    summary: string;
    /** Detailed flip conditions */
    flipConditions: FlipCondition[];
    /** Assumption sensitivity: how much each assumption must change to flip */
    assumptionSensitivity: AssumptionSensitivity[];
    /** What would change the result (for display) */
    whatWouldChange: string[];
}
export interface FlipCondition {
    factorId: string;
    factorLabel: string;
    currentValue: number;
    targetValue: number;
    deltaNeeded: number;
    reachable: boolean;
    description: string;
}
export interface AssumptionSensitivity {
    assumption: string;
    currentValue: number;
    thresholdValue: number;
    deltaNeeded: number;
    reachable: boolean;
    description: string;
    /** The change that flips the result, worded on its own (set when reachable). */
    shift?: string;
}
/** Analyze robustness of the decision. */
export declare function analyzeRobustness(options: DecisionOption[], factors: DecisionFactor[], scored: ScoredOption[], sens: SensitivityResult, assumptions?: Assumption[]): RobustnessResult;
/** Cached wrapper for analyzeRobustness */
export declare function analyzeRobustnessCached(options: DecisionOption[], factors: DecisionFactor[], scored: ScoredOption[], sens: SensitivityResult, assumptions?: Assumption[], stakes?: string, mode?: string): ReturnType<typeof analyzeRobustness>;
