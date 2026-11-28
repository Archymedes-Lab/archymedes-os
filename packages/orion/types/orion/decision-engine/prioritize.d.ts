export declare const PRIORITY_DIMENSIONS: readonly ["impact", "urgency", "reach", "confidence", "effort", "leverage", "reversibility"];
export type PriorityDimension = (typeof PRIORITY_DIMENSIONS)[number];
/** The question and the five levels (worst/least → most) Jev is asked for each dimension. */
export declare const PRIORITY_QUESTIONS: Record<PriorityDimension, {
    question: string;
    levels: string[];
}>;
export interface PriorityJudgment {
    optionId: string;
    /** dimension → distribution over its five levels */
    dims: Record<PriorityDimension, number[]>;
}
export type EisenhowerQuadrant = "do" | "schedule" | "delegate" | "drop";
export type EffortQuadrant = "quick_win" | "big_bet" | "fill_in" | "money_pit";
export type Framework = "rice" | "ice" | "wsjf" | "leverage" | "eisenhower";
export interface PriorityRow {
    optionId: string;
    /** Expected level, 0..1, per dimension. */
    level: Record<PriorityDimension, number>;
    eisenhower: EisenhowerQuadrant;
    effortMatrix: EffortQuadrant;
    rice: number;
    ice: number;
    wsjf: number;
    leverage: number;
    door: "one_way" | "two_way";
    /** 1 = first, per framework. */
    ranks: Record<Framework, number>;
    /** Consensus position, 1 = do first. */
    rank: number;
    /** P(highest WSJF), exact over the beliefs, ties split. */
    pFirst: number;
}
export interface Priorities {
    rows: PriorityRow[];
    /** Kendall's W over the five frameworks, 0 (no agreement) … 1 (identical orders). */
    agreement: number;
    first: string | null;
    /** Urgent and important: the Eisenhower "do now" items, in consensus order. */
    urgent: string[];
    /** Highest leverage option. */
    highestLeverage: string | null;
    /** Quick wins, in consensus order. */
    quickWins: string[];
}
export declare function prioritize(judgments: PriorityJudgment[]): Priorities;
