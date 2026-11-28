import type { DecisionCategory, Stakes } from "../types";
import type { DecisionMode } from "./mode";
export interface DecisionTemplate {
    id: string;
    name: string;
    /** Ionicons name. */
    icon: string;
    mode: DecisionMode;
    stakes: Stakes;
    category: DecisionCategory[];
    /** One line under the name. */
    blurb: string;
    /** Labels and starting values for the option fields (2–4). */
    options: {
        placeholder: string;
        value: string;
    }[];
    factors: {
        label: string;
        importance: number;
        reason: string;
    }[];
    /** Business templates show in business mode, personal ones otherwise. Default personal. */
    audience?: "personal" | "business";
    /** The question as the person might have typed it, from their option names. */
    question: (options: string[]) => string;
}
export declare const TEMPLATES: DecisionTemplate[];
export declare const BUSINESS_TEMPLATES: DecisionTemplate[];
export declare const ALL_TEMPLATES: DecisionTemplate[];
export declare const templateById: (id: string) => DecisionTemplate | null;
/** Trimmed, de-duplicated option names (2–4), or null when there are fewer than two. */
export declare function templateOptions(names: string[]): string[] | null;
