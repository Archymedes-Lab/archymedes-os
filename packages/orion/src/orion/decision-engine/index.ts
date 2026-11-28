// Barrel: deterministic math only. No network, no LLM here.
export * from "./expectedValue";
export * from "./factArithmetic";
export * from "./uncertainty";
export * from "./scenarios";
export * from "./sensitivity";
export * from "./weightSensitivity";
export * from "./informationGain";
export * from "./normalize";
export * from "./stoppingRule";
export * from "./safety";
export * from "./constraints";
export * from "./policy";
export * from "./simulation";
export * from "./informationValue";
export * from "./reasons";
export * from "./calibration";
export * from "./duel";
export * from "./optionGeneration";
export * from "./confidence";
export * from "./robustness";
export * from "./decisionModes";
export * from "./aftermath";
// checkIns' OutcomeRating would collide with calibration's star export; re-export it under an alias.
export {
  createDecisionRecord,
  recordCheckIn,
  recordOutcome,
  generateReflectionPrompt,
  aggregateLessons,
  scoreDecisionQuality,
} from "./checkIns";
export type {
  DecisionRecord,
  CheckInSchedule,
  CheckInRating,
  OutcomeRating as CheckInOutcomeRating,
} from "./checkIns";
export * from "./creative";
export * from "./prioritize";
