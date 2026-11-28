import type { ScenarioResult, SensitivityResult } from "../types";
import type { RobustnessResult } from "./robustness";
import type { ConfidenceResult } from "./confidence";
export interface CacheEntry<T> {
    value: T;
    timestamp: number;
    hits: number;
}
export declare class ComputationCache<T> {
    private cache;
    private maxSize;
    private ttl;
    constructor(maxSize?: number, ttlMs?: number);
    get(args: unknown[]): T | undefined;
    set(args: unknown[], value: T): void;
    clear(): void;
    stats(): {
        size: number;
        maxSize: number;
        entries: {
            key: string;
            hits: number;
            age: number;
        }[];
    };
}
export declare const robustnessCache: ComputationCache<RobustnessResult>;
export declare const confidenceCache: ComputationCache<ConfidenceResult>;
export declare const scenariosCache: ComputationCache<ScenarioResult>;
export declare const sensitivityCache: ComputationCache<SensitivityResult>;
/**
 * Deterministic key from the decision state: option/factor signatures plus the
 * stakes and ceremony mode that shape the analysis. Stable across re-renders so
 * cached results are reused until the working set actually changes.
 */
export declare function makeDecisionKey(options: {
    id: string;
    label: string;
    outcomes: unknown[];
}[], factors: {
    id: string;
    label: string;
    weight: number;
}[], stakes: string, mode: string): string;
/** Memoizing wrapper: same inputs hit the cache, changing inputs call `fn`. */
export declare function withCache<TArgs extends unknown[], TValue>(fn: (...args: TArgs) => TValue, cache: ComputationCache<TValue>, keyFn: (...args: TArgs) => string): (...args: TArgs) => TValue;
