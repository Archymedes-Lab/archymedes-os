import { type PriorityDimension } from "../orion/decision-engine/prioritize";
export declare const EXTRA_DIMENSIONS: readonly ["defensibility", "quality"];
export type ExtraDimension = (typeof EXTRA_DIMENSIONS)[number];
export type Dim = PriorityDimension | ExtraDimension;
export declare const DIMS: readonly Dim[];
export type Dims = Record<Dim, number[]>;
/**
 * `levels` are the short words people answer with; `criteria`, when present, are what Jev is shown instead: concrete
 * situations, one per level, because the Jev docs advise "describe situations, not degrees" (primitives/score). Orion's
 * seven questions are shared with Orion and keep their wording here.
 */
export declare const QUESTIONS: Record<Dim, {
    question: string;
    levels: string[];
    criteria?: string[];
}>;
/** Short names for the UI. */
export declare const DIM_LABEL: Record<Dim, string>;
/** What kind of moat or outcome a task mainly builds. */
export declare const TRACKS: {
    readonly revenue: "Revenue: someone can pay";
    readonly data_loop: "Data loop: outcomes only we hold";
    readonly paid_access: "Paid access enforced on our servers";
    readonly trust: "Trust: signing, keys, security";
    readonly ownership: "Ownership: org, IP, marks, backups";
    readonly distribution: "Distribution: leads, channels, reach";
    readonly quality: "Quality: tests, installs, reliability";
    readonly other: "Other";
};
export type Track = keyof typeof TRACKS;
export declare const uniform: () => number[];
export declare const expectedLevel: (p: number[]) => number;
/**
 * Jev's documented Score confidence (docs.typesafe.ai/confidence): 1 − (mean distance from the most likely level) ÷
 * (the same for a uniform answer), floored at 0. Distance-aware: a split between neighbours is surer than a split
 * between opposite ends, which entropy cannot see.
 */
export declare function scoreConfidence(p: number[]): number;
export declare const entropy: (p: number[]) => number;
