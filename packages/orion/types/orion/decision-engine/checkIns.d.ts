import type { Stakes, DecisionModeType } from "../types";
import type { FollowUpStep } from "./followUp";
export interface DecisionRecord {
    id: string;
    /** User's original decision text */
    rawInput: string;
    /** Extracted decision structure */
    extraction: {
        title: string;
        category: string[];
        options: {
            id: string;
            label: string;
            description?: string;
        }[];
        factors: {
            id: string;
            label: string;
            weight: number;
        }[];
        stakes: Stakes;
        mode: DecisionModeType;
    };
    /** The option the user chose */
    chosenOptionId: string;
    /** The option ORION recommended (if any) */
    recommendedOptionId?: string;
    /** Whether user went against ORION's recommendation */
    againstRecommendation: boolean;
    /** JEV scores at decision time */
    scores: {
        optionId: string;
        jev: number;
        confidence: number;
    }[];
    /** Key assumptions at decision time */
    assumptions: {
        id: string;
        statement: string;
        confidence: number;
    }[];
    /** Key evidence at decision time */
    evidence: {
        id: string;
        content: string;
        reliability: number;
    }[];
    /** Constraints at decision time */
    constraints: {
        id: string;
        name: string;
        type: string;
    }[];
    /** Early warning signals to watch */
    earlyWarningSignals: string[];
    /** When the decision was made */
    decidedAt: string;
    /** Check-in schedule */
    checkIns: CheckInSchedule[];
    /** Current status */
    status: "open" | "decided" | "reviewed";
    /** Outcome rating when reviewed */
    outcomeRating?: OutcomeRating;
    /** Actual outcome notes */
    outcomeNotes?: string;
    /** What was learned */
    lesson?: string;
}
export interface CheckInSchedule {
    id: string;
    /** Days after decision */
    days: number;
    /** Due date */
    dueAt: string;
    /** Prompt for the check-in */
    prompt: string;
    /** Status */
    status: "pending" | "completed" | "skipped";
    /** When completed */
    completedAt?: string;
    /** User's rating at check-in */
    rating?: CheckInRating;
    /** User's notes at check-in */
    notes?: string;
}
export type CheckInRating = "better" | "expected" | "worse";
export interface OutcomeRating {
    /** Overall: better/expected/worse than predicted */
    overall: CheckInRating;
    /** Per-factor ratings */
    factors: {
        factorId: string;
        label: string;
        rating: CheckInRating;
        notes?: string;
    }[];
    /** Surprises */
    surprises: string[];
    /** What would user do differently */
    wouldChange?: string;
}
/** Create a new decision record for learning. */
export declare function createDecisionRecord(input: {
    rawInput: string;
    extraction: DecisionRecord["extraction"];
    chosenOptionId: string;
    recommendedOptionId?: string;
    scores: DecisionRecord["scores"];
    assumptions: DecisionRecord["assumptions"];
    evidence: DecisionRecord["evidence"];
    constraints: DecisionRecord["constraints"];
    earlyWarningSignals: string[];
    checkInPlan: FollowUpStep[];
}): DecisionRecord;
/** Record a check-in response. */
export declare function recordCheckIn(record: DecisionRecord, checkInId: string, rating: CheckInRating, notes?: string): DecisionRecord;
/** Record the final outcome and learnings. */
export declare function recordOutcome(record: DecisionRecord, outcome: OutcomeRating): DecisionRecord;
/** Generate a reflection prompt based on decision history. */
export declare function generateReflectionPrompt(record: DecisionRecord): string;
/** Aggregate lessons from multiple decisions. */
export declare function aggregateLessons(records: DecisionRecord[]): {
    patterns: {
        pattern: string;
        count: number;
        examples: string[];
    }[];
    calibration: {
        overconfident: number;
        underconfident: number;
        wellCalibrated: number;
    };
};
/** Decision quality score (§30). */
export declare function scoreDecisionQuality(record: DecisionRecord): {
    level: "strong" | "moderate" | "weak";
    score: number;
    criteria: {
        name: string;
        met: boolean;
        detail: string;
    }[];
};
