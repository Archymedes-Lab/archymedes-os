import type { DecisionFactor, DecisionOption } from "../types";
export type DivergenceLevel = 
/** No choice yet, a single option, or no scores to compare with. */
"none"
/** The chosen option is the leader (or tied for it). */
 | "aligned"
/** Not the leader, but too close for the estimates to tell apart. */
 | "tossup"
/** Clearly not the leader. */
 | "against"
/** Not the leader by a wide, confident margin. */
 | "strongly_against";
export interface ImpliedPriority {
    factorId: string;
    label: string;
    /** The factor's current share of the decision, 0–1. */
    from: number;
    /** The share at which the chosen option becomes the leader, 0–1. */
    to: number;
}
export interface Divergence {
    level: DivergenceLevel;
    chosenId: string | null;
    leaderId: string | null;
    /** The chosen option shares first place with another: there was no leader to follow or go against. */
    tied: boolean;
    /** JEV points given up by not choosing the leader. 0 when aligned. */
    gap: number;
    /** gap ÷ combined uncertainty of the two options. Around 1 the likely ranges stop overlapping. */
    certainty: number;
    /** The leader is at least as good on every factor: no weighting of the listed factors favours the choice. */
    dominated: boolean;
    /** The cheapest single-factor reweighting that makes the choice the leader; null when there is none. */
    implied: ImpliedPriority | null;
}
/** Below this the two options are within the noise of the estimates. */
export declare const TOSSUP_CERTAINTY = 1;
/** A gap this small is a toss-up however confident the estimates claim to be. */
export declare const TOSSUP_GAP = 0.75;
export declare const STRONG_CERTAINTY = 1.25;
export declare const STRONG_GAP = 2;
/**
 * How a choice sits against the comparison.
 * `chosenId` null, fewer than two options, or `hasSignal` false (nothing was scored) all give level "none".
 */
export declare function divergence(options: DecisionOption[], factorsIn: DecisionFactor[], chosenId: string | null, hasSignal?: boolean): Divergence;
/** The factor weights after taking the implied priority at its word. Weights still sum to 1. */
export declare function applyImpliedPriority(factorsIn: DecisionFactor[], implied: ImpliedPriority): DecisionFactor[];
