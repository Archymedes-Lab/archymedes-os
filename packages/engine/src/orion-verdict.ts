import { calculateDecisionConfidence } from "@archymedes/orion/orion/decision-engine/confidence";
import { generateReasons } from "@archymedes/orion/orion/decision-engine/reasons";
import { analyzeRobustness } from "@archymedes/orion/orion/decision-engine/robustness";
import { sensitivity } from "@archymedes/orion/orion/decision-engine/sensitivity";
import { shouldStop } from "@archymedes/orion/orion/decision-engine/stoppingRule";
import { scoreAll } from "@archymedes/orion/orion/decision-engine/uncertainty";
import type { DecisionFactor, DecisionOption, Reason, Stakes } from "@archymedes/orion/orion/types";
import type { EvaluationResult } from "./types";

/**
 * Orion's verdict on an evaluated decision: the options and scenarios Archymedes
 * already has, run through Orion's own engine. JEV with uncertainty bands, the
 * sensitivity and robustness of the lead (what would flip it), Orion's decision
 * confidence, and its stopping rule (decide now, or learn more first). Pure.
 */

export interface OrionVerdict {
  leaderId: string | null;
  options: { id: string; name: string; jev: number; low: number; high: number; confidence: number }[];
  robustness: { level: string; summary: string; whatWouldChange: string[] };
  confidence: { level: string; score: number; reasons: string[] };
  stop: { stop: boolean; reason: string };
  reasons: string[];
  factors: { id: string; label: string; weight: number }[];
}

const FACTORS: DecisionFactor[] = [
  { id: "revenue", label: "Revenue gained", weight: 0.6 },
  { id: "cost", label: "What it costs", weight: 0.25 },
  { id: "advantage", label: "Lasting advantage", weight: 0.15 },
];

/** Stakes from the size of the bet relative to the goal's intervention target. */
export function stakesOf(maxAbsMinor: number, targetMinor: number): Stakes {
  const r = maxAbsMinor / Math.max(1, targetMinor);
  return r >= 2 ? "major" : r >= 0.75 ? "significant" : r >= 0.15 ? "normal" : "tiny";
}

export function orionVerdict(result: EvaluationResult, opts: { reversibility?: number; targetMinor: number; costs?: Record<string, number> }): OrionVerdict | null {
  const alts = result.alternatives.filter((a) => a.complete && a.scenarios.length);
  if (alts.length < 2) return null;
  // Orion reads impacts on a −10..+10 scale: scale every money figure by the largest one in play.
  const cost = (id: string) => opts.costs?.[id] ?? 0;
  const moat = (a: (typeof alts)[number]) => a.moatPotentialMinor ?? 0;
  const maxAbs = Math.max(1, ...alts.flatMap((a) => [...a.scenarios.map((s) => Math.abs(s.deltaRevenueMinor)), cost(a.id), moat(a)]));
  const scale = (x: number) => Math.max(-10, Math.min(10, (x / maxAbs) * 10));
  const options: DecisionOption[] = alts.map((a) => ({
    id: a.id,
    label: a.name,
    reversibility: a.isBaseline ? 1 : (opts.reversibility ?? 0.5),
    outcomes: a.scenarios.map((s) => ({
      id: `${a.id}:${s.key}`,
      label: s.label,
      probability: s.probability,
      probabilityConfidence: a.isBaseline ? 0.8 : 0.6,
      factors: [
        { factorId: "revenue", value: scale(s.deltaRevenueMinor) },
        { factorId: "cost", value: -scale(cost(a.id)) },
        { factorId: "advantage", value: scale(moat(a)) },
      ],
    })),
  }));
  const scored = scoreAll(options, FACTORS);
  const sens = sensitivity(options, FACTORS);
  const robust = analyzeRobustness(options, FACTORS, scored, sens);
  const conf = calculateDecisionConfidence(options, FACTORS, scored, sens);
  const sorted = [...scored].sort((a, b) => b.jev - a.jev);
  const leader = sorted[0];
  const gap = sorted.length > 1 ? sorted[0].jev - sorted[1].jev : 0;
  const leadOpt = options.find((o) => o.id === leader?.optionId);
  const stop = shouldStop({ gap, stakes: stakesOf(maxAbs, opts.targetMinor), reversibility: leadOpt?.reversibility ?? 0.5, questionsAsked: 1, maxQuestions: 2 });
  const reasons = generateReasons({ scored, options, sensitivity: sens, hasSignal: true })
    .map(reasonText)
    .filter(Boolean)
    .slice(0, 4);
  const name = new Map(alts.map((a) => [a.id, a.name]));
  return {
    leaderId: leader?.optionId ?? null,
    options: sorted.map((s) => ({ id: s.optionId, name: name.get(s.optionId) ?? s.optionId, jev: round(s.jev), low: round(s.low), high: round(s.high), confidence: round(s.confidence) })),
    robustness: { level: robust.level, summary: robust.summary, whatWouldChange: robust.whatWouldChange.slice(0, 3) },
    confidence: { level: String(conf.level), score: round(conf.score), reasons: conf.reasons.slice(0, 4) },
    stop,
    reasons,
    factors: FACTORS.map((f) => ({ id: f.id, label: f.label, weight: f.weight })),
  };
}

const round = (x: number) => Math.round(x * 100) / 100;
const reasonText = (r: Reason): string => r.text;
