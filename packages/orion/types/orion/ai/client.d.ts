export interface FactorScore {
    optionId: string;
    factorId: string;
    /** -10..+10 expected impact */
    value: number;
    /** 0..1 Score confidence (§7) */
    probabilityConfidence: number;
}
