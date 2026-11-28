import { type Dim, type Dims } from "./dims";
import { type EffortScale } from "./value";
/** The dimensions a debrief or check-in measures directly. */
export declare const MEASURED: Dim[];
/** Shrinkage strength: noise σ = 1 level, prior τ₀ = 0.5 levels → K = 4 pseudo-observations of "no bias". */
export declare const SHRINK = 4;
/** One outcome. `w` (default 1) is how much it counts: an agent's unconfirmed self-report counts for less. */
export interface Observation {
    dim: Dim;
    predicted: number;
    actual: number;
    dist?: number[];
    w?: number;
}
export interface Bias {
    dim: Dim;
    n: number;
    bias: number;
    raw: number;
    mae: number;
    applied: boolean;
}
export interface EffortModel {
    n: number;
    a: number;
    b: number; /** Typical overrun factor at a "weeks"-sized task. */
    ratio: number;
}
export interface TrackRecord {
    n: number;
    rps: number;
    skill: number;
}
export interface Learned {
    bias: Record<string, Bias>;
    effort: EffortModel;
    temperature: {
        n: number;
        t: number;
    };
    record: TrackRecord;
}
/**
 * `shrink` is the prior's strength in pseudo-observations; `shiftEffort` also applies the effort level bias as a shift
 * (the agent lane, which has no separate effort scale in the ranking).
 */
export declare function biases(obs: Observation[], shrink?: number, shiftEffort?: boolean): Record<string, Bias>;
/** Fibonacci size at a fractional level (linear between the steps). */
export declare const sizeAt: (level: number) => number;
/** Bayesian linear regression of ln(actual/predicted) on ln(predicted/3), with independent normal priors. */
export declare function effortModel(obs: Observation[]): EffortModel;
/** Effort in size units, corrected: size × exp(a + b·ln(size/3)). */
export declare const effortScale: (m: EffortModel) => EffortScale;
/** cdm B2: maximum a-posteriori temperature on top of Orion's beliefs, from observed levels. */
export declare function fitTemperature(obs: Observation[]): {
    n: number;
    t: number;
};
/** Ranked probability score for an ordinal belief and the observed level: 0 is perfect, lower is better. */
export declare function rps(p: number[], actual: number): number;
export declare function trackRecord(obs: Observation[]): TrackRecord;
export declare function learn(obs: Observation[], shrink?: number, shiftEffort?: boolean): Learned;
/** Move a five-level belief by `by` levels (fractional), keeping the mass inside the scale. */
export declare function shift(p: number[], by: number): number[];
/** Orion's beliefs corrected by our track record: the fitted temperature, then the shrunk level bias. */
export declare function calibrated(dims: Dims, l: Pick<Learned, "bias"> & Partial<Pick<Learned, "temperature">>): Dims;
