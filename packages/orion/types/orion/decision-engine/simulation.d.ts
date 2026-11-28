import type { DecisionFactor, DecisionOption, ScoredOption, SensitivityResult } from "../types";
export type SimulationChangeType = "factor-weight" | "outcome-value" | "outcome-probability" | "outcome-confidence" | "reversibility";
export interface SimulationChange {
    type: SimulationChangeType;
    /** Human label for the thing being changed, used in the explanation. */
    target: string;
    /** New value, in the units of the field being changed. */
    value: number;
    optionId?: string;
    factorId?: string;
    /** Which outcome, for outcome-scoped changes. Defaults to all of them. */
    outcomeId?: string;
}
export interface SimulationDelta {
    optionId: string;
    label: string;
    before: number;
    after: number;
    delta: number;
}
export interface SimulationResult {
    originalLeaderId: string;
    simulatedLeaderId: string;
    changed: boolean;
    /** Rank positions that moved, if any. */
    rankingChanged: boolean;
    deltas: SimulationDelta[];
    scored: ScoredOption[];
    originalScored: ScoredOption[];
    stabilityBefore: "high" | "medium" | "low";
    stabilityAfter: "high" | "medium" | "low";
    /** Exact thresholds recomputed under the simulated model. */
    sensitivity: SensitivityResult;
    applied: number;
    /** Changes that named something the model does not contain. */
    skipped: string[];
    explanation: string;
}
export declare function simulate(options: DecisionOption[], factors: DecisionFactor[], changes: SimulationChange[]): SimulationResult;
