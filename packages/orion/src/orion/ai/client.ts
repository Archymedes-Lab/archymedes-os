// Only the FactorScore type from Orion's ai/client.ts; its network code is not vendored.
export interface FactorScore {
  optionId: string;
  factorId: string;
  /** -10..+10 expected impact */
  value: number;
  /** 0..1 Score confidence (§7) */
  probabilityConfidence: number;
}
