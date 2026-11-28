export type OutcomeRating = "much-better" | "better" | "as-expected" | "worse" | "much-worse";
export declare const OUTCOME_RATINGS: OutcomeRating[];
export declare function ratingToImpact(rating: OutcomeRating): number;
/** How far along the good/bad scale the rating sits, as a 0..1 probability. */
export declare function ratingToProbability(rating: OutcomeRating): number;
export interface OutcomeRecord {
    decisionId: string;
    /** What the model predicted for the chosen option, in -10..+10 units. */
    expectedOutcome: number | null;
    /** The user's rating, if they have given one. */
    rating: OutcomeRating | null;
}
export interface CalibrationBucket {
    /** Lower bound of the predicted band, on the -10..+10 scale. */
    from: number;
    to: number;
    count: number;
    /** Mean the model predicted across the bucket. */
    predicted: number;
    /** Mean the user actually reported. */
    actual: number | null;
    /** actual − predicted. Positive means ORION was too cautious. */
    bias: number | null;
}
export declare function calibrate(records: OutcomeRecord[]): CalibrationBucket[];
export interface CalibrationSummary {
    reviewed: number;
    pending: number;
    buckets: CalibrationBucket[];
    /** Mean predicted, mean reported, or null when nothing is reviewed yet. */
    predicted: number | null;
    actual: number | null;
    /** actual − predicted. Positive means ORION was too cautious. */
    bias: number | null;
    /** Plain-language read of the trend, or a reason there isn't one yet. */
    message: string;
}
export declare function calibrationSummary(records: OutcomeRecord[]): CalibrationSummary;
/**
 * How far off one decision turned out to be, in model units. Null when the
 * decision recorded no prediction, since there is nothing to compare.
 */
export declare function outcomeError(record: OutcomeRecord): number | null;
