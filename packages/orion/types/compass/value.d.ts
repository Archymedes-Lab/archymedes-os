import type { Dim, Dims } from "./dims";
import { type Link } from "./flow";
export declare const FIB: number[];
/** RICE's published confidence steps: a guess still counts for half. */
export declare const CONF: number[];
export declare const COD_DIMS: Dim[];
export declare const COD_WEIGHT: Record<string, number>;
/**
 * Whether work is moat-worthy, decided by Orion alone from Jev's defensibility belief: P(level ≥ "Clearly" harder to
 * copy) at least MOAT_P. No model text, title or proposal wording enters it, so every surface (list, agents, MCP,
 * scan, email) shows the same verdict for the same belief.
 */
export declare const MOAT_LEVEL = 3, MOAT_P = 0.5;
export declare function moatVerdict(d: Pick<Dims, "defensibility"> | null | undefined): {
    p: number;
    worthy: boolean;
} | null;
/** How many tasks count as "the top" for P(top-k) and for value of information. */
export declare const TOP_K = 5;
export declare const SAMPLES = 800;
/** Effort in Fibonacci size units, corrected by our own track record (src/calibrate.ts). Identity by default. */
export type EffortScale = (fib: number) => number;
/** Exact E[own] under independent beliefs: E[conf] · E[CoD] · E[1/effort]. */
export declare function expectedOwn(d: Dims, effort?: EffortScale): number;
export interface Item {
    id: string;
    dims: Dims; /** Optional lane-specific effort correction. */
    effort?: EffortScale;
}
export interface Graph {
    links: Link[];
    status: Map<string, string>;
}
export interface ValueRow {
    id: string;
    /** E[own value]. */
    own: number;
    /** E[own + value passed back from the open work it feeds]. */
    value: number;
    blocked: boolean;
    /** P(in the top TOP_K of the work that can start now), P(first), and the 10th–90th percentile of its rank. */
    pTop: number;
    pFirst: number;
    rankLo: number;
    rankHi: number;
    /** cdm's innovation measure: E[max(V − V_first, 0)], how much better than the current first choice it could be. */
    ei: number;
}
/** Expected value with the flow, and whether each task still waits on an unfinished blocker. */
export declare function expectedValues(items: Item[], graph: Graph, effort?: EffortScale): {
    own: Map<string, number>;
    flows: Map<string, import("./flow").FlowInfo>;
};
/** Order: doable before blocked, then by expected value, then id (stable and independent of input order). */
export declare function order(ids: string[], value: (id: string) => number, blocked: (id: string) => boolean): string[];
/** mulberry32: small, fast, seeded; the same beliefs always give the same page. */
export declare function rng(seed: number): () => number;
/**
 * Rank robustness by simulation: draw every task's levels from its beliefs, value the draw (with the flow), rank the
 * work that can start now, and count. Blocked tasks are not in the race: they cannot be done first.
 */
export declare function robustness(items: Item[], graph: Graph, effort?: EffortScale, samples?: number, seed?: number): Map<string, Pick<ValueRow, "pTop" | "pFirst" | "rankLo" | "rankHi" | "ei">>;
/** Confidence level (0..1) at or below which a task is unproven: "a guess" or "weak signals". */
export declare const UNPROVEN = 0.4;
/** The bold bet must be able to beat the first task by at least this share of its value, in expectation. */
export declare const MIN_EI = 0.01;
/**
 * cdm's innovation slot (MATH.md §3): besides the first choice, the one unproven task with the most upside over it,
 * E[max(V − V_first, 0)]. Unknown is not risky: an unproven task is not vetoed; it is a bet to test cheaply first.
 */
export declare function boldBet(rows: {
    optionId: string;
    rank: number;
    ei: number;
    value: number;
    blockedBy: string[];
    level: {
        confidence: number;
    };
}[]): string | null;
/**
 * Preposterior value of information for "what level is `dim` on task `id`?": over the answers Orion thinks possible,
 * weighted by its belief, how many of the top-k tasks change (plus 2 if the first one does). Exact, because the
 * expected order only needs E[own], and fixing one dimension of one task changes only that task's E[own].
 */
export declare function valueOfAnswer(items: Item[], graph: Graph, id: string, dim: Dim, effort?: EffortScale): number;
