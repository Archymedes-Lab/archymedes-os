/** Relative gap below which two values are equal (atoms merge, ties split). */
export declare const TIE_TOL = 1e-9;
/** Compaction threshold. 2048 keeps a decision with 8 factors well under a few ms in JS. */
export declare const MAX_ATOMS = 2048;
export type Kind = "score" | "choice" | "noul";
/** Priors from the jev-1.13 audit: Choice/Score overconfident (T > 1), Noul underconfident (T < 1). Kept for jev-1.14 until refit on outcomes. */
export declare const TEMPERATURE: Record<Kind, number>;
export declare const SMOOTHING: Record<Kind, number>;
/** (1−η)p + ηu: moves raw output with exact 0/1 values into the open simplex. */
export declare const interior: (p: number[], eta: number) => number[];
/** ⊕_j w_j ⊙ p_j — the log opinion pool, also the orbit barycenter when every w is 1/n. */
export declare function combine(ps: number[][], weights: number[]): number[];
/** (1/T) ⊙ p. T > 1 softens an overconfident judge; ranking is preserved. */
export declare const temper: (p: number[], temperature: number) => number[];
/** decode → interior → orbit barycenter → temper. `decoded` holds one distribution per orbit member, in label order. */
export declare function belief(kind: Kind, decoded: number[][]): number[];
export declare const noulBelief: (pYes: number) => number;
/** Score answers come keyed by presented position; undo a presentation order (`order[k]` = label shown at k). */
export declare function relabel(byPosition: number[], order: number[]): number[];
/** Score is ordinal, so reversal is the only re-ordering allowed: it cancels direction bias (cdm B4). */
export declare const reversalOrbit: (n: number) => number[][];
/** Choice is unordered: the cyclic orbit removes any multiplicative position bias exactly. */
export declare const cyclicOrbit: (n: number) => number[][];
export declare class Lottery {
    readonly x: number[];
    readonly p: number[];
    private constructor();
    static of(x: number[], p: number[], maxAtoms?: number): Lottery;
    static point(v: number): Lottery;
    /** Trusted constructor for atoms already sorted, distinct and normalised (compaction output). */
    static sorted(x: number[], p: number[]): Lottery;
    /** `ok` with probability 1−q, `fail` with probability q. */
    static bernoulli(ok: number, fail: number, q: number): Lottery;
    combine(other: Lottery, op: (a: number, b: number) => number): Lottery;
    add(other: Lottery): Lottery;
    mul(other: Lottery): Lottery;
    scale(c: number): Lottery;
    shift(c: number): Lottery;
    /** this with probability 1−q, other with probability q. */
    mix(other: Lottery, q: number): Lottery;
    mean(): number;
    std(): number;
    /** Mean of the worst α of the probability mass (lower tail). */
    cvar(alpha: number): number;
    /** P(X ≤ t). */
    cdf(t: number): number;
}
/** An action in a race: value V if it goes ahead, removed (−∞) with probability `fail`. */
export interface Competitor {
    value: Lottery;
    fail: number;
}
/**
 * Exact P(competitor i is the best), ties split fairly (cdm L4):
 * Σ_x p_i(x) ∫₀¹ Π_{j≠i} (F_j(x⁻) + p_j(x) t) dt, because ∫₀¹ t^k dt = 1/(k+1) averages 1/(1+#ties).
 */
export declare function pBest(cs: Competitor[]): number[];
/** E[max_j U_j] = Σ_x x·ΔΠ_j F_j(x) (cdm L5). */
export declare function expectedMax(cs: Competitor[]): number;
/**
 * E[max(V − B, 0)]: what the option could add over the status quo; monotone in the spread (cdm L6).
 * Exact in O(n + m): for each atom b of B, Σ_{v > b} p_v (v − b) = (Σ_{v>b} p_v v) − b·(Σ_{v>b} p_v), read off
 * suffix sums of V with one pointer, because both supports are sorted. The product lottery it replaces had
 * n·m atoms (4M for two compacted lotteries) and took seconds.
 */
export declare function expectedImprovement(v: Lottery, base: Lottery): number;
export interface CreativeDimension {
    id: string;
    weight: number; /** utility per level, worst → best; default 0..1 evenly spaced */
    values?: number[];
    levels: number;
}
export interface CreativeLimit {
    id: string;
    /** hard: irreversible or unacceptable — it gates; soft: it costs */
    hard: boolean;
    /**
     * A hard limit that can ask for a check but never rule an option out on its own: one a model read into the
     * person's words. Its risk still counts toward falling back to the status quo.
     */
    checkOnly?: boolean;
}
export interface CreativeProblem {
    dimensions: CreativeDimension[];
    limits: CreativeLimit[];
}
export interface CreativeJudgment {
    optionId: string;
    /** The status quo everything is compared against. At most one. */
    baseline?: boolean;
    /** dimension id → distribution over its levels, worst → best */
    dims: Record<string, number[]>;
    /** limit id → P(violation) */
    violations: Record<string, number>;
    /** distribution over novelty levels, least → most novel */
    novelty: number[];
    /** niche id → probability */
    niche?: Record<string, number>;
}
export interface CreativePolicy {
    alpha: number;
    clearBelow: number;
    rejectAbove: number;
    softPenalty: number;
    downsideTolerance: number;
    minNovelty: number;
    voiCost: number;
    nullValue: number;
}
export declare const DEFAULT_POLICY: CreativePolicy;
export type GateStatus = "clear" | "verify" | "reject";
export interface CreativeStats {
    id: string;
    baseline: boolean;
    status: GateStatus;
    /** Hard limits to check before acting (verify only). */
    checks: string[];
    /** P(fails a hard check) */
    fail: number;
    mean: number;
    std: number;
    cvar: number;
    /** 0..1, least → most novel */
    novelty: number;
    niche: string;
    pBest: number;
    /** Expected improvement over the status quo. */
    ei: number;
    reliable: boolean;
    /** U as atoms for drawing; compacted. */
    utility: Lottery;
}
export interface CreativeDecision {
    stats: CreativeStats[];
    commit: string;
    innovation: string | null;
    portfolio: Record<string, number>;
    evpi: number;
    escalate: string[];
}
export declare const NULL_BASELINE = "\u2205";
export declare function valueLottery(problem: CreativeProblem, j: CreativeJudgment, policy: CreativePolicy): Lottery;
export declare function gate(problem: CreativeProblem, j: CreativeJudgment, policy: CreativePolicy): {
    status: GateStatus;
    checks: string[];
    fail: number;
};
export declare function creativeDecide(problem: CreativeProblem, judgments: CreativeJudgment[], policyIn?: Partial<CreativePolicy>): CreativeDecision;
/** A belief over 5 levels → ORION's −10..+10 factor value and a 0..1 confidence (1 − normalised std). */
export declare function toFactorScore(dist: number[]): {
    value: number;
    probabilityConfidence: number;
};
/**
 * The inverse, for scores that arrive as a point and a confidence (a general LLM, not a decision model): mass
 * `confidence` on the nearest level, the rest spread by closeness. Lets the creative engine run on any judge.
 */
export declare function fromPoint(level: number, confidence: number, levels?: number): number[];
