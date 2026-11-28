import { type Framework as OrionFramework, type PriorityRow } from "../orion/decision-engine/prioritize";
import type { Dims } from "./dims";
import { type Link } from "./flow";
import { type EffortScale } from "./value";
export type Framework = OrionFramework | "moat" | "craft" | "flow";
export declare const FRAMEWORKS: Framework[];
export interface Judged {
    id: string;
    dims: Dims;
    effort?: EffortScale;
}
/** The links between tasks and every task's status (done ones too, so finished blockers stop blocking). */
export interface Graph {
    links: Link[];
    status: Map<string, string>;
}
export interface Row extends Omit<PriorityRow, "ranks" | "level"> {
    level: Record<keyof Dims, number>;
    /** Defensibility built per unit of effort, counting what it unlocks. */
    moat: number;
    /** Quality raised per unit of effort, counting impact. */
    craft: number;
    /** Own value plus the value passed back from the open tasks it feeds. */
    flow: number;
    blockedBy: string[];
    unlocks: string[];
    boosts: string[];
    ranks: Record<Framework, number>;
    /** E[own value] and E[own + passed-on value], the number the order is built on. */
    own: number;
    value: number;
    /** Simulated over Orion's beliefs, among the work that can start now: P(top 5), P(first), 10th–90th pct rank. */
    pTop: number;
    rankLo: number;
    rankHi: number;
    /** Expected improvement over the first choice (cdm's innovation measure). */
    ei: number;
}
export interface Ranking {
    rows: Row[];
    agreement: number;
    first: string | null; /** cdm's innovation slot. */
    bold: string | null;
}
export interface RankOptions {
    effort?: EffortScale;
    samples?: number;
}
export declare function rank(items: Judged[], graph?: Graph, opts?: RankOptions): Ranking;
