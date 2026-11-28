import type { Assumption, ConstraintWarning, Criterion, DecisionOption, Evidence, Reason, SafetyClass, ScoredOption, SensitivityResult } from "../types";
import type { ConstraintViolation } from "./constraints";
export interface ReasonInput {
    scored: ScoredOption[];
    options: DecisionOption[];
    sensitivity: SensitivityResult;
    violations?: ConstraintViolation[];
    warnings?: ConstraintWarning[];
    evidence?: Evidence[];
    assumptions?: Assumption[];
    criteria?: Criterion[];
    safety?: SafetyClass;
    /** False when the model has no estimates at all — never claim a winner then. */
    hasSignal?: boolean;
}
export declare function generateReasons(input: ReasonInput): Reason[];
