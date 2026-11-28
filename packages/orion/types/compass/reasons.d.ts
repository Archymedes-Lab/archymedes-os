import type { Dim } from "./dims";
export interface Reason {
    text: string;
    tone: "good" | "warn" | "info";
}
/** The task's place in the flow: what it is waiting on and what it fuels. */
export interface FlowFacts {
    waitingOn?: string;
    unlocks: number;
    boosts: number;
}
export declare function reasons(level: Record<Dim, number>, track: string, door: "one_way" | "two_way", f?: FlowFacts): Reason[];
