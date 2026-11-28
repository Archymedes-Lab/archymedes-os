import type { DecisionFactor, DecisionOption, Stakes } from "../types";
import type { FactorScore } from "../ai/client";
/** factorId → option that does best on it; null = about equal. */
export type Duels = Record<string, string | null>;
/** Impact given to the option that wins a factor; the others stay at 0 ("no better"). */
export declare const DUEL_WIN = 5;
/** Scores for the factors answered so far; unanswered pairs are left out so they stay neutral. */
export declare function duelScores(options: {
    id: string;
}[], duels: Duels): FactorScore[];
export declare function optionsFromDuels(options: DecisionOption[], factors: DecisionFactor[], duels: Duels): DecisionOption[];
/**
 * The next factor worth a tap, most important first, or null when JEV says to stop:
 * every factor answered, the usual stopping rule fires, or what is left to ask is
 * worth too little to overturn the lead.
 */
export declare function nextDuel(options: DecisionOption[], factors: DecisionFactor[], duels: Duels, stakes: Stakes): {
    factor: DecisionFactor | null;
    gap: number;
    settled: boolean;
};
