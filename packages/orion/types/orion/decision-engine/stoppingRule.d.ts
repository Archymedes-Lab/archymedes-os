import type { Stakes } from "../types";
export interface StopInput {
    gap: number;
    stakes: Stakes;
    reversibility: number;
    questionsAsked: number;
    maxQuestions: number;
}
export declare function shouldStop(in_: StopInput): {
    stop: boolean;
    reason: string;
};
export declare function questionBudgetFor(stakes: Stakes): number;
