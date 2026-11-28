import type { DecisionFactor, DecisionOption, Unknown, Constraint, Assumption } from "../types";
export type InformationKind = "explicit" | "factor-spread" | "uninformed" | "constraint" | "assumption" | "risk";
export interface InformationCandidate {
    id: string;
    question: string;
    kind: InformationKind;
    factorId?: string;
    constraintId?: string;
    assumptionId?: string;
    riskId?: string;
    /**
     * How many JEV points resolving this could move, from the model. 0 means it
     * cannot change the winner, which is why we do not ask.
     */
    estimatedImpact: number;
    canChangeResult: boolean;
    /** 0..1 — how little the current model knows about this. */
    doubt: number;
    /** Priority factors for question selection */
    resolvesHardConstraint: boolean;
    resolvesMajorUncertainty: boolean;
    distinguishesLeaders: boolean;
    affectsLargeWeight: boolean;
    eliminatesUnrealisticOption: boolean;
    /** Ranking key. 0 means "do not ask". */
    score: number;
}
/**
 * Rank what is worth learning. Explicit questions (the extractor's own
 * missing-information list) keep their order below factor-derived candidates,
 * because those are backed by the model and these are not.
 *
 * Priority order for question selection:
 * 1. Resolves hard constraints (highest priority)
 * 2. Resolves major uncertainty that distinguishes leaders
 * 3. Affects large criterion weights
 * 4. Eliminates unrealistic options
 * 5. General factor uncertainty
 */
export declare function rankInformationValue(options: DecisionOption[], factors: DecisionFactor[], missing?: string[], constraints?: Constraint[], assumptions?: Assumption[], risks?: Array<{
    id: string;
    description: string;
}>): InformationCandidate[];
/** Only the candidates worth asking, strongest first. */
export declare function worthAsking(candidates: InformationCandidate[], limit?: number): InformationCandidate[];
/**
 * Missing-information records for persistence: everything the model flags as
 * unresolved, with its real estimated impact attached.
 */
export declare function identifyUnknowns(options: DecisionOption[], factors: DecisionFactor[], missing?: string[]): Unknown[];
/**
 * The single best next thing to check, phrased for the result screen.
 * Returns the "you know enough" line when nothing can change the answer.
 */
export declare function computeInformationValue(options: DecisionOption[], factors: DecisionFactor[], missing?: string[]): {
    topUnknown: string;
    impact: string;
};
