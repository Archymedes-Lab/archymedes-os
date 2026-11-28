import type { DecisionFactor, DecisionOption } from "../types";
import type { DecisionMode } from "./mode";
export type CallKind = "clear" | "lean" | "coin";
export interface TheCall {
    kind: CallKind;
    optionId: string;
    label: string;
    /** "Go with X." */
    headline: string;
    /** Why, in one or two short sentences. */
    line: string;
}
/** Small deterministic hash, so the same decision and flip number always land the same way. */
export declare function seededIndex(seed: string, size: number): number;
export declare function makeTheCall(input: {
    options: DecisionOption[];
    factors: DecisionFactor[];
    mode: DecisionMode;
    /** False when nothing has been scored yet. */
    signal: boolean;
    /** Decision id plus flip count: re-flipping changes the coin, rerendering does not. */
    seed: string;
    /** Factors behind the lead, strongest first (from `sensitivity`). */
    drivers?: {
        label: string;
        impact: number;
    }[];
}): TheCall | null;
