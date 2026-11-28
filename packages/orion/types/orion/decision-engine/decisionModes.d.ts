import type { DecisionModeType, DecisionOption, DecisionFactor, Stakes } from "../types";
import type { Obligation } from "./optionGeneration";
export type { DecisionModeType } from "../types";
export interface ModeProfile {
    type: DecisionModeType;
    /** Human-readable name */
    name: string;
    /** Description of when this mode applies */
    description: string;
    /** Typical option generation strategy */
    optionStrategy: "explicit" | "binary" | "resource_allocation" | "prioritization" | "sequence" | "go_no_go" | "tradeoff" | "experiment";
    /** Question budget multiplier */
    questionBudgetMultiplier: number;
    /** Whether to include "do nothing / wait" options */
    includeWaitOption: boolean;
    /** Whether to include compromise options */
    includeCompromise: boolean;
    /** Whether to include experiment options */
    includeExperiment: boolean;
    /** Scoring emphasis */
    scoringEmphasis: "expected_value" | "downside" | "constraint_satisfaction" | "tradeoff";
    /** Sensitivity focus */
    sensitivityFocus: "flip_thresholds" | "dominant_factors" | "assumption_sensitivity";
    /** Aftermath time horizons */
    aftermathHorizons: string[];
    /** Early warning signal types to watch for */
    warningSignals: string[];
}
/** Detect the decision mode from context, obligations, and options. */
export declare function detectDecisionMode(input: {
    text: string;
    obligations: Obligation[];
    options: DecisionOption[];
    factors: DecisionFactor[];
    stakes: Stakes;
}): DecisionModeType;
/** Get the mode profile for a decision type. */
export declare function getModeProfile(mode: DecisionModeType): ModeProfile;
/** Generate options appropriate for the decision mode. */
export declare function generateModeOptions(mode: DecisionModeType, baseOptions: DecisionOption[], obligations: Obligation[], factors: DecisionFactor[]): DecisionOption[];
/** Adjust question budget based on mode. */
export declare function adjustQuestionBudgetForMode(baseBudget: number, mode: DecisionModeType): number;
