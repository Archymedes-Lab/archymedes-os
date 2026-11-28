export declare const LANES: readonly ["team", "agent"];
export type Lane = (typeof LANES)[number];
export declare const isLane: (v: unknown) => v is Lane;
export declare const KINDS: {
    readonly approval: "Approval: a person must say yes (deploy, merge, publish, sign, send)";
    readonly credential: "Credentials or an account only a person holds";
    readonly spend: "Money: a purchase, a plan, a budget";
    readonly legal: "Legal, licence, privacy or terms";
    readonly decision: "A product or priority decision";
    readonly information: "Information or context the agent cannot find";
    readonly access: "Access or a tool the agent lacks (not a credential)";
    readonly external: "Someone outside the team (a customer, a vendor, a service)";
};
export type Kind = keyof typeof KINDS;
export declare const isKind: (v: unknown) => v is Kind;
/** Kinds where only a person can authorise: never worked around automatically. */
export declare const AUTHORITY: ReadonlySet<Kind>;
/** How long a practical blocker waits for a person before the agent is told to find a way around it. */
export declare const SLA_HOURS = 24;
/** Agent-lane shrinkage: 1 pseudo-observation of "no bias" (the team lane uses 4). */
export declare const AGENT_SHRINK = 1;
/** Weight of an agent's own debrief: unreviewed, confirmed by a person, disputed by a person. */
export declare const AGENT_DEBRIEF_WEIGHT: {
    readonly unreviewed: 0.5;
    readonly confirmed: 1;
    readonly disputed: 0;
};
export type Resolution = "done" | "declined" | "workaround" | "withdrawn";
export interface Intervention {
    id: number;
    taskId: string;
    kind: Kind;
    need: string;
    tried: string | null;
    status: "open" | "resolved";
    createdBy: string;
    createdAt: string;
    resolvedBy: string | null;
    resolvedAt: string | null;
    resolution: Resolution | null;
    note: string | null;
}
export type Action = "proceed" | "wait" | "work-around" | "stop";
export interface Directive {
    action: Action;
    why: string;
    hint?: string;
    interventionId?: number;
    auto?: boolean;
}
/** What an agent should do on a task, from that task's interventions (any order), at `clock`. */
export declare function directive(ivs: Intervention[], clock?: Date): Directive;
/** Order agent work: what it can act on now (proceed, work around) before what waits; stable within each group. */
export declare const actionable: (a: Action) => a is "proceed" | "work-around";
/** How much one debrief teaches the agent lane. */
export declare function agentLaneWeight(debriefBy: string | null, review: string | null, isAgent: (who: string | null) => boolean): number;
