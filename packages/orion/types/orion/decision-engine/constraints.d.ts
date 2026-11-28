import type { Constraint, ConstraintWarning, DecisionFactor, DecisionOption } from "../types";
export interface ConstraintViolation {
    constraint: Constraint;
    optionId: string;
    optionLabel: string;
    reason: string;
}
/** Expected impact of one option on one factor, in -10..+10 model units. */
export declare function impactOn(option: DecisionOption, factorId: string): number | null;
/**
 * HARD constraints that rule options out. Returns violations plus any
 * constraints that could not be evaluated against the current model.
 */
export declare function evaluateConstraints(constraints: Constraint[], options: DecisionOption[], factors?: DecisionFactor[]): {
    violations: ConstraintViolation[];
    warnings: ConstraintWarning[];
};
/** Default JEV penalty for a SOFT violation, by severity unless overridden. */
export declare function softPenalty(constraint: Constraint): number;
/**
 * SOFT constraints do not block; they subtract from the JEV used for ranking.
 * Keys are option ids.
 */
export declare function constraintPenalties(constraints: Constraint[], options: DecisionOption[], factors?: DecisionFactor[]): Map<string, number>;
/**
 * PREFERENCE constraints only order options that are otherwise tied, so they
 * never change a JEV. Returns the preferred option ids in declaration order.
 */
export declare function preferenceOrder(constraints: Constraint[]): string[];
export interface RankedOption {
    optionId: string;
    score: number;
}
/**
 * Drop hard-constraint violations, subtract soft penalties, then sort. Ties
 * fall back to PREFERENCE order and then to option id, so the ranking is
 * total and stable across runs.
 */
export declare function applyConstraintPolicy(recommendations: RankedOption[], violations: ConstraintViolation[], penalties?: Map<string, number>, preferences?: string[]): RankedOption[];
/** Normalized factor weights, exposed so callers rank consistently with JEV. */
export declare function constraintFactors(factors: DecisionFactor[]): DecisionFactor[];
