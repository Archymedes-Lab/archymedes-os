import type { DecisionOption, DecisionFactor, ScoredOption, SensitivityResult, Evidence, Assumption, Constraint, Unknown, ConfidenceLevel } from "../types";
export interface ConfidenceFactors {
    /** Score separation between leader and runner-up (0..1) */
    scoreSeparation: number;
    /** Average evidence quality across all options (0..1) */
    evidenceQuality: number;
    /** Fraction of assumptions that are resolved/validated (0..1) */
    assumptionCertainty: number;
    /** Sensitivity stability (0..1) - 1 = very stable, 0 = fragile */
    sensitivityStability: number;
    /** Fraction of critical unknowns resolved (0..1) */
    unknownResolution: number;
    /** Fraction of hard constraints satisfied (0..1) */
    constraintCertainty: number;
    /** User preference certainty (0..1) */
    preferenceCertainty: number;
}
export interface ConfidenceResult {
    level: ConfidenceLevel;
    score: number;
    factors: ConfidenceFactors;
    reasons: string[];
}
/** Calculate decision confidence from multiple factors. */
export declare function calculateDecisionConfidence(options: DecisionOption[], factors: DecisionFactor[], scored: ScoredOption[], sens: SensitivityResult, evidence?: Evidence[], assumptions?: Assumption[], constraints?: Constraint[], unknowns?: Unknown[], criteria?: Array<{
    weight: number;
}>): ConfidenceResult;
/** Cached wrapper for calculateDecisionConfidence */
export declare function calculateDecisionConfidenceCached(options: DecisionOption[], factors: DecisionFactor[], scored: ScoredOption[], sens: SensitivityResult, evidence?: Evidence[], assumptions?: Assumption[], constraints?: Constraint[], unknowns?: Unknown[], criteria?: Array<{
    weight: number;
}>, stakes?: string, mode?: string): ReturnType<typeof calculateDecisionConfidence>;
