import type { Stakes } from "../types";
import type { DecisionMode } from "./mode";
export type FollowUpKind = "outcome" | "open";
export interface FollowUpStep {
    kind: FollowUpKind;
    /** Days after the decision was saved. */
    days: number;
    /** What the check-in asks. */
    prompt: string;
}
export declare function followUpPlan(input: {
    mode: DecisionMode;
    stakes: Stakes;
    decided: boolean;
    reversibility?: number;
}): FollowUpStep[];
/** ISO due date for a step, counted from `from`. */
export declare const dueDate: (from: Date, days: number) => string;
