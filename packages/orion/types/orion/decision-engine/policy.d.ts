import type { Assumption, BlockedOption, Constraint, Criterion, DecisionFactor, DecisionOption, Evidence, PolicyVerdict, Reason, SafetyClass, ScoredOption, SensitivityResult, Stakes } from "../types";
import type { ConstraintViolation, RankedOption } from "./constraints";
export interface PolicyInput {
    scored: ScoredOption[];
    options: DecisionOption[];
    factors?: DecisionFactor[];
    constraints?: Constraint[];
    sensitivity?: SensitivityResult;
    evidence?: Evidence[];
    assumptions?: Assumption[];
    criteria?: Criterion[];
    safety?: SafetyClass;
    stakes?: Stakes;
    /** False when no factor impact has been estimated. Blocks any verdict. */
    hasSignal?: boolean;
}
/**
 * The leading option as the verdict saw it.
 *
 * `jev` is the option's raw JEV; `score` is what the ranking actually used,
 * after hard constraints removed rivals and soft penalties were subtracted.
 * The UI reports `gap` from here rather than recomputing it from raw JEV, which
 * would ignore penalties and compare against the wrong runner-up.
 */
export interface PolicyLeader {
    optionId: string;
    jev: number;
    score: number;
    /** Adjusted score of the option it beat, or null when none remained. */
    runnerUpScore: number | null;
    /** Adjusted difference to the runner-up, or null when none remained. */
    gap: number | null;
    confidence: number;
}
export interface PolicyResult {
    verdict: PolicyVerdict;
    recommendation: ScoredOption | null;
    leader: PolicyLeader | null;
    /** Final ranking after hard constraints, soft penalties and preference order. */
    ranking: RankedOption[];
    violations: ConstraintViolation[];
    blockedOptions: BlockedOption[];
    /** Constraints that could not be evaluated, and other notices. */
    warnings: string[];
    reasons: Reason[];
    needsReview: boolean;
    /** Every reason review was flagged, not just the first. */
    reviewReasons: string[];
}
/** Confidence below this is too weak to present a pick without a caveat. */
export declare const REVIEW_CONFIDENCE = 0.6;
export declare function evaluatePolicy(input: PolicyInput): PolicyResult;
