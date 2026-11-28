/** Ratings as recorded in History and check-ins. */
export declare const RATING_ZONE: Record<string, Zone>;
export type Zone = "well" | "mixed" | "hard";
export type Odds = {
    well: number;
    mixed: number;
    hard: number;
};
export interface Observation {
    /** The aftermath's odds at this spread, for the moment nearest the rating; null when there is no picture. */
    predict: (spread: number) => Odds | null;
    zone: Zone;
}
export interface Calibration {
    spread: number;
    /** Observations that had a picture to check against. */
    n: number;
    /** Mean Brier score at spread 1 and at the fitted spread (0 is perfect, 2 is always wrong). */
    brierBefore: number | null;
    brierAfter: number | null;
}
export declare function calibrate(observations: Observation[]): Calibration;
