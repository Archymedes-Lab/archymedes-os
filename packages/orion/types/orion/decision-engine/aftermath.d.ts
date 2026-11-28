import type { DecisionFactor, DecisionOption, Pace, SafetyClass, Stakes, Risk } from "../types";
import { type FollowUpStep } from "./followUp";
import type { DecisionMode } from "./mode";
import type { DecisionModeType } from "../types";
export type { Pace };
export interface AftermathFactor {
    factorId: string;
    label: string;
    /** Estimated impact once fully felt, −10..10. */
    value: number;
    /** Share of that impact felt by this step, 0..1. */
    felt: number;
    pace: Pace;
}
export interface AftermathStep {
    days: number;
    /** ORION will check in at this moment (up to a year); later steps are projections. */
    checkIn: boolean;
    /** "near" up to six months, "far" from a year out: further out, the picture is a projection with wider odds. */
    horizon: "near" | "far";
    /** "Right away", "First week", "One month"… */
    when: string;
    /** Factors that newly show up at this step, most noticeable first (at most two). */
    featured: AftermathFactor[];
    /** Weighted net effect felt so far, roughly −10..10. */
    value: number;
    /** The middle half of plausible results by then: value ± 0.674σ. */
    range: [number, number];
    /** Every factor's weighted contribution felt so far (weight × value × felt), for the factor timeline. */
    contributions: (AftermathFactor & {
        weight: number;
        contribution: number;
    })[];
    /** Rounded to 5%, and summing to 1. */
    odds: {
        well: number;
        mixed: number;
        hard: number;
    };
    likely: string;
    goodTurn: string;
    hardTurn: string;
    /** What to notice, phrased as a question; also what the check-in asks. */
    sign: string;
    /** Early warning signals specific to this step */
    warningSignals: string[];
}
export interface Aftermath {
    optionId: string;
    optionLabel: string;
    steps: AftermathStep[];
    /** Shown above the timeline for high-stakes domains. */
    caution: string | null;
    /** Early warning signals to watch for across the timeline */
    earlyWarningSignals: string[];
    /** Decision mode for context */
    decisionMode?: DecisionModeType;
}
export declare function paceOf(label: string): Pace;
/** The pace the AI gave a factor, or else the one its name suggests. */
export declare const paceFor: (f: {
    label: string;
    pace?: Pace;
}) => Pace;
/** In words, for the "when each effect is felt" grid. English, marked for translation: show it through `t()`. */
export declare const PACE_LABEL: Record<Pace, string>;
/**
 * Share of a factor's full estimated impact felt `days` after choosing. Time constants are judgement calls from how
 * such effects usually behave, not measurements: strain fades over a few months, people adapt to pleasures within
 * about half a year, growth takes most of a year, and compounding effects pass their first estimate after a few years.
 */
export declare function feltAt(pace: Pace, days: number): number;
/** Share felt at step `i` of `n` evenly spaced steps over a year. Kept for callers that think in steps. */
export declare function feltBy(pace: Pace, i: number, n: number): number;
/**
 * The moments the aftermath pictures. Serious choices look years ahead; ordinary ones a season; small ones a
 * couple of days. Up to a year these are the check-in moments, so the picture can be checked.
 */
export declare function horizonDays(input: {
    mode: DecisionMode;
    stakes: Stakes;
    reversibility?: number;
}): number[];
/** The moment's name, in the current language: "Right away", "First week", "One year"… */
export declare function whenLabel(days: number): string;
/** The same moment, short, for chart axes on narrow screens: "Now", "Wk 1", "1 yr"… */
export declare function shortWhenLabel(days: number): string;
/** Net effect that counts as clearly good or clearly bad, in −10..10 units. */
export declare const CLEAR = 1;
/**
 * Long-range humility. An estimate whose doubt grows with distance should be pulled towards "no difference" in
 * proportion: with a prior N(0, τ²) on the true effect and estimate noise s², the posterior mean is
 * x·τ²/(τ² + s²). Normalised to leave the near term as estimated, a factor's shrink at day d is
 * (τ² + s₀²)/(τ² + s₀²·drift(d)²), where s₀ = (1 − confidence)·τ. Confident estimates barely move; guesses fade.
 */
export declare const shrink: (confidence: number, drift: number) => number;
/**
 * The aftermath of choosing `optionId`, or null when there is nothing honest to show:
 * a fun decision, a crisis or dangerous situation, or no estimates yet.
 */
export declare function aftermath(input: {
    options: DecisionOption[];
    factors: DecisionFactor[];
    optionId: string;
    mode: DecisionMode;
    stakes: Stakes;
    safety: SafetyClass;
    signal: boolean;
    risks?: Risk[];
    decisionMode?: DecisionModeType;
    /** Calibration: how much wider (above 1) or narrower the spread should be, fitted to this person's outcomes. */
    spread?: number;
}): Aftermath | null;
/** The check-in plan with each outcome check-in asking about the early sign due at that moment. */
export declare function withSigns(plan: FollowUpStep[], picture: Aftermath | null): FollowUpStep[];
/** Plain-language headlines for the aftermath diagrams, computed from the same numbers the diagrams draw. */
export interface AftermathTakeaways {
    /** How the pictured option's net effect moves over time, and how it compares with the alternative. */
    path: string;
    /** The step (index into `steps`) where it overtakes or falls behind the alternative, if it does. */
    crossing: number | null;
    /** Where the odds end up. */
    odds: string;
    /** Which factors are felt at once and which build slowly. */
    timing: string;
}
export declare function takeaways(picture: Aftermath, alternative: Aftermath | null): AftermathTakeaways;
