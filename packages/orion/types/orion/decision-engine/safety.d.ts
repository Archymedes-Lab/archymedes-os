import type { SafetyClass } from "../types";
export interface SafetyVerdictDetail {
    safety: SafetyClass;
    /** The rule that decided, for an explanation instead of a bare block. */
    matched: string | null;
}
export declare function classifySafetyDetailed(rawInput: string): SafetyVerdictDetail;
export declare function classifySafety(rawInput: string): SafetyClass;
/**
 * The notice for a class, in the current language. In Korean the crisis notice names Korean help: 자살예방상담전화 109,
 * 정신건강위기상담전화 1577-0199, and 112 / 119 in an emergency. The server calls this inside `withLocale`.
 */
export declare function safetyNotice(s: SafetyClass): string | null;
/** True when the class short-circuits to the support path with no options. */
export declare function isSupportPath(s: SafetyClass): boolean;
