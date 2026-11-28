import type { Assumption, Criterion, DecisionFactor, Pace, DecisionOption, Evidence, ScenarioScore } from "../types";
import type { FactorScore } from "./client";
/** importance 0..1 → normalized weights summing to 1. */
export declare function weightsFromImportance(factors: {
    id: string;
    label: string;
    importance: number;
    pace?: Pace;
}[]): DecisionFactor[];
export interface BuildExtras {
    /**
     * Weighted ways each option can play out. When supplied for every option the
     * engine gets real outcome structure, which is what makes scenarios,
     * sensitivity and uncertainty bands meaningful. Absent → one honest expected
     * outcome per option, exactly as before.
     */
    scenarios?: ScenarioScore[] | null;
    /** Per-option reversibility 0..1 (§8). Defaults to 0.6. */
    reversibility?: Record<string, number>;
}
/** An inference reply is usable only when every requested pair occurs exactly
 * once, with finite model values. Unknown references never become neutral data.
 */
export declare function validScoreMatrix(options: {
    id: string;
}[], factors: {
    id: string;
}[], scores: unknown, targets?: {
    optionId: string;
    factorId: string;
}[]): scores is FactorScore[];
/**
 * One honest outcome per option: "choose X, expected impact".
 * Score → -10..+10 value; mean Score confidence → probabilityConfidence (§7).
 * Uncertainty bands (not invented good/bad splits) carry the doubt.
 *
 * With `scenarios` the option instead gets one outcome per scenario, each with
 * its own probability and confidence. A factor a scenario does not mention
 * stays 0 rather than inheriting the flat estimate — mixing an expectation into
 * a specific branch is how fabricated numbers get in.
 */
export declare function buildOptionsFromScores(options: {
    id: string;
    label: string;
}[], factors: DecisionFactor[], scores: FactorScore[] | null, extras?: BuildExtras): DecisionOption[];
/** True when every option carries real outcome structure worth testing. */
export declare function hasOutcomeStructure(options: DecisionOption[]): boolean;
/**
 * Flat ScenarioScore input → the scenario set to model with, or null.
 *
 * The rules are all-or-nothing, and null means "no scenarios at all":
 *   - every option must have at least one branch, because a model that gives
 *     one option an uncertainty range and another a bare expectation cannot be
 *     compared honestly;
 *   - every branch must name only known factors and stay in range. Clamping an
 *     out-of-range value would quietly invent a plausible number.
 */
export declare function scenariosByOption(options: {
    id: string;
}[], factors: DecisionFactor[], scenarios: ScenarioScore[]): ScenarioScore[] | null;
export interface CriteriaApplication {
    options: DecisionOption[];
    factors: DecisionFactor[];
    /** Criteria that matched no factor, so the user knows they had no effect. */
    unmatched: string[];
}
/**
 * Fold user-declared criteria into the model:
 *   MAXIMIZE — value as estimated (the default).
 *   MINIMIZE — the factor's impact is negated, so "lower is better" and a
 *              high JEV keeps meaning "better outcome".
 *   NEUTRAL  — weight 0, so the factor is recorded but cannot move the result.
 *
 * Criteria match factors by label (case-insensitive). This only rewrites the
 * options handed to the engine; the stored estimates stay as the user entered
 * them.
 */
export declare function applyCriteria(options: DecisionOption[], criteria: Criterion[], factors: DecisionFactor[]): CriteriaApplication;
export interface EvidenceApplication {
    options: DecisionOption[];
    /** Mean reliability × relevance across attached evidence. */
    support: number;
    /** Plain-language account of what the evidence did to confidence. */
    note: string;
    /** Criteria/assumptions that referenced evidence we could not find. */
    unmatched: string[];
}
/** How much a piece of evidence can raise confidence at most. */
export declare const MAX_EVIDENCE_LIFT = 0.5;
/** Confidence lost per unverified assumption. */
export declare const ASSUMPTION_DISCOUNT = 0.15;
/**
 * Let supporting evidence raise, and unverified assumptions lower, the
 * confidence attached to each outcome — never the other way round. Confidence
 * widens the uncertainty band, so this is the honest direction: better
 * evidence narrows it, more guesswork widens it. The JEV itself is untouched;
 * evidence changes how much we trust the ranking, not the ranking.
 */
export declare function applyEvidenceConfidence(options: DecisionOption[], evidence: Evidence[], assumptions?: Assumption[]): EvidenceApplication;
/**
 * An answer means "this factor matters most": boost its weight and
 * renormalize. factorId null ("they're equal") leaves weights unchanged.
 */
export declare function applyAnswerToWeights(factors: DecisionFactor[], factorId: string | null, boost?: number): DecisionFactor[];
/** True when no scored signal exists (all values 0) — UI should say so. */
export declare function hasSignal(options: DecisionOption[]): boolean;
/**
 * Learned priors (§16): labels the user has picked as "matters most" get a
 * gentle boost before normalization — share-proportional, capped, so a long
 * history informs without dictating. priors maps lowercase label → count.
 */
export declare function applyLearnedPriors(factors: DecisionFactor[], priors: Record<string, number>): DecisionFactor[];
