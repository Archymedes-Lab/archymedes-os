import type { SafetyClass, Stakes } from "../types";
export type InputKind = "decision" | "greeting" | "fact-question" | "too-short";
export type DecisionMode = "playful" | "everyday" | "serious";
export declare const isMode: (value: unknown) => value is DecisionMode;
export interface IntentReading {
    kind: InputKind;
    /** One sentence to show when the input is not a decision; empty for decisions. */
    message: string;
}
/** Whether the text reads as a choice someone is making. Safety is checked separately and always wins. */
export declare function readIntent(raw: string): IntentReading;
/**
 * How much ceremony a decision deserves. Safety and stakes outrank wording: a high-stakes domain or significant
 * stakes are always serious, and nothing that touches a weighty subject is ever treated as a game.
 */
export declare function decisionMode(input: {
    text: string;
    stakes: Stakes;
    safety: SafetyClass;
}): DecisionMode;
/** How many "what matters most" questions each kind of decision is worth. */
export declare function questionBudgetForMode(mode: DecisionMode, stakes: Stakes): number;
