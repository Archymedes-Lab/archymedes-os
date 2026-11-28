import type { DecisionFactor, DecisionOption, ScenarioResult } from "../types";
/** Tilt strength, in utility units (utilities run roughly -10..+10). */
export declare const TILT = 0.35;
/** Extra mass given to outcomes whose likelihood we are unsure about. */
export declare const DOUBT_TILT = 1;
export declare function runScenarios(options: DecisionOption[], factors: DecisionFactor[]): ScenarioResult;
/**
 * True when the model carries no outcome structure to test. Scenarios on such
 * a model are a no-op, and the UI should say so instead of implying robustness.
 */
export declare function scenariosAreInert(options: DecisionOption[]): boolean;
