export type LinkKind = "unblocks" | "boosts";
export interface Link {
    from: string;
    to: string;
    kind: LinkKind;
}
/** All ancestors and descendants, at their shortest distance. Cycles never include the selected task. */
export declare function influence(id: string, links: Link[]): {
    upstream: Map<string, number>;
    downstream: Map<string, number>;
};
export interface FlowInfo {
    /** Own value plus the share passed back from the open tasks it feeds. */
    flow: number;
    /** Unfinished tasks that must be done before this one can be. */
    blockedBy: string[];
    /** Open tasks this one unblocks. */
    unlocks: string[];
    /** Open tasks this one boosts. */
    boosts: string[];
    /** Every task that feeds this one (any status). */
    fedBy: {
        id: string;
        kind: LinkKind;
    }[];
    /** Every task this one feeds (any status). */
    feeds: {
        id: string;
        kind: LinkKind;
    }[];
}
/** Share of a fed task's flow passed back along each kind of link. Below 1, so value fades with distance. */
export declare const PASS: Record<LinkKind, number>;
export declare function flow(own: Map<string, number>, status: Map<string, string>, links: Link[]): Map<string, FlowInfo>;
/** Would adding from → to close a loop? True if `from` is already reachable from `to`. */
export declare function wouldCycle(links: Link[], from: string, to: string): boolean;
/** Open tasks that become doable once `id` is done: their only unfinished blocker is `id`. */
export declare function unlockedBy(id: string, status: Map<string, string>, links: Link[]): string[];
/**
 * Stage of each task in the flow: 0 for tasks nothing feeds, else one past the latest feeder. With `pull`, a task is
 * then moved as far right as its own links allow (just before the earliest task it feeds), which keeps lines short.
 */
export declare function stages(ids: string[], links: Link[], pull?: boolean): Map<string, number>;
