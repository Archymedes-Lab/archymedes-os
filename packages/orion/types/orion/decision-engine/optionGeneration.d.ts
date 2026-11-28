import type { DecisionOption, DecisionFactor, ReversibilityLevel, Provenance } from "../types";
export interface Obligation {
    id: string;
    description: string;
    type: "need" | "constraint" | "preference";
    provenance: Provenance;
}
export interface GeneratedOption {
    id: string;
    label: string;
    description: string;
    rationale: string;
    assumptions: string[];
    risks: string[];
    reversibility: ReversibilityLevel;
    requiredResources: string;
    opportunityCost: string;
}
/** Generate plausible options from competing obligations/needs. */
export declare function generateOptionsFromObligations(obligations: Obligation[], factors: DecisionFactor[], stakes: "tiny" | "normal" | "significant" | "major", reversibilityHint?: number): GeneratedOption[];
/** Convert generated options to DecisionOption format for the engine. */
export declare function toDecisionOptions(generated: GeneratedOption[], factors: DecisionFactor[]): DecisionOption[];
