import { buildOptionsFromScores, hasSignal } from "@archymedes/orion/orion/ai/model";
import { aftermath as localAftermath } from "@archymedes/orion/orion/decision-engine/aftermath";
import { evaluatePolicy, scoreAll, sensitivity } from "@archymedes/orion/orion/decision-engine/index";
import type { DecisionFactor } from "@archymedes/orion/orion/types";
import type { AftermathStep, AiTrace, FactorScore, OrionLive, OrionModel, Stakes } from "./orion";
import { OrionError } from "./orion";

/**
 * One Orion decision, split the way the deployed Orion app splits it: the live server judges each option against
 * each factor (Jev), Orion's deterministic engine (vendored, unchanged) builds the options, ranks them, tests the
 * ranking's sensitivity and gives the verdict, and the live server words the aftermath of the pick.
 */

export interface DecideInput {
  title: string;
  context: string;
  stakes: Stakes;
  options: { id: string; label: string; reversibility?: number }[];
  factors: { id: string; label: string; weight: number }[];
  /** Ask Orion to picture what follows the pick. Costs one more AI call. */
  aftermath?: boolean;
}

export interface Decision {
  title: string;
  scores: FactorScore[];
  ai: AiTrace | null;
  verdict: string;
  pick: string | null;
  confidence: number | null;
  stable: boolean;
  ranking: { id: string; score: number }[];
  reasons: string[];
  drivers: { label: string; impact: number }[];
  model: OrionModel;
  aftermath: AftermathStep[] | null;
  /** "orion-ai": Orion's live wording; "orion-local": Orion's engine picture, worded here, as the deployed app does. */
  aftermathSource: "orion-ai" | "orion-local" | null;
  aftermathError?: string;
}

/** Orion's own aftermath picture (vendored engine), in plain words, for when the live wording is unavailable. */
export function localAftermathSteps(input: DecideInput, model: OrionModel, optionId: string): AftermathStep[] | null {
  const factors: DecisionFactor[] = model.factors.map((f) => ({ id: f.id, label: f.label, weight: f.weight, provenance: f.provenance }));
  const options = model.options.map((o) => ({ ...o, outcomes: o.outcomes.map((x) => ({ ...x, factors: x.factors.map((f) => ({ ...f })) })) }));
  const pic = localAftermath({ options: options as never, factors, optionId, mode: "serious" as never, stakes: input.stakes, safety: "normal", signal: true });
  if (!pic) return null;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return pic.steps.slice(0, 6).map((st) => {
    const shows = st.featured.map((f) => `${f.label} ${f.value > 0.5 ? "improves" : f.value < -0.5 ? "worsens" : "holds steady"}`).join("; ");
    return {
      likely: `${st.when}: ${shows || "little changes yet"}.`,
      goodTurn: `Goes well: ${pct(st.odds.well)} likely by then.`,
      hardTurn: `Goes badly: ${pct(st.odds.hard)} likely by then (mixed ${pct(st.odds.mixed)}).`,
    };
  });
}

export function modelFrom(input: DecideInput, scores: FactorScore[]): OrionModel {
  const factors: DecisionFactor[] = input.factors.map((f) => ({ id: f.id, label: f.label, weight: f.weight, provenance: "MODEL_ASSUMED" }));
  const built = buildOptionsFromScores(input.options.map((o) => ({ id: o.id, label: o.label })), factors, scores, {
    reversibility: Object.fromEntries(input.options.map((o) => [o.id, o.reversibility ?? 0.6])),
  });
  return {
    options: built.map((o) => ({
      id: o.id,
      label: o.label,
      reversibility: o.reversibility,
      outcomes: o.outcomes.map((x) => ({ id: x.id, label: x.label, probability: x.probability, probabilityConfidence: x.probabilityConfidence, factors: x.factors.map((f) => ({ factorId: f.factorId, value: f.value })) })),
    })),
    factors: factors.map((f) => ({ id: f.id, label: f.label, weight: f.weight, provenance: "MODEL_ASSUMED" as const })),
    safety: "normal",
  };
}

/** The engine half: pure, so it is tested without the network. */
export function verdictOf(input: DecideInput, scores: FactorScore[]) {
  const factors: DecisionFactor[] = input.factors.map((f) => ({ id: f.id, label: f.label, weight: f.weight, provenance: "MODEL_ASSUMED" }));
  const built = buildOptionsFromScores(input.options.map((o) => ({ id: o.id, label: o.label })), factors, scores, {
    reversibility: Object.fromEntries(input.options.map((o) => [o.id, o.reversibility ?? 0.6])),
  });
  const scored = scoreAll(built, factors);
  const sens = sensitivity(built, factors);
  const policy = evaluatePolicy({ scored, options: built, factors, constraints: [], sensitivity: sens, safety: "normal", stakes: input.stakes, hasSignal: hasSignal(built) });
  return {
    verdict: String(policy.verdict),
    pick: policy.recommendation?.optionId ?? policy.leader?.optionId ?? null,
    confidence: policy.recommendation?.confidence ?? policy.leader?.confidence ?? null,
    stable: Boolean(sens.stable),
    ranking: policy.ranking.map((r) => ({ id: r.optionId, score: Math.round(r.score * 100) / 100 })),
    reasons: policy.reasons.map((r) => r.text).slice(0, 5),
    drivers: sens.dominantFactors.slice(0, 3).map((x) => ({ label: x.label, impact: Math.round(x.impact * 100) / 100 })),
  };
}

export async function decide(orion: OrionLive, input: DecideInput): Promise<Decision> {
  const { scores, ai } = await orion.scoreFactors({
    context: input.context,
    stakes: input.stakes,
    options: input.options.map((o) => ({ id: o.id, label: o.label })),
    factors: input.factors.map((f) => ({ id: f.id, label: f.label })),
  });
  const v = verdictOf(input, scores);
  const model = modelFrom(input, scores);
  let aftermath: AftermathStep[] | null = null;
  let aftermathSource: Decision["aftermathSource"] = null;
  let aftermathError: string | undefined;
  if (input.aftermath && v.pick) {
    try {
      const r = await orion.aftermath({ ...model, title: input.title, optionId: v.pick, mode: "serious", stakes: input.stakes });
      if (r?.steps?.length) {
        aftermath = r.steps;
        aftermathSource = "orion-ai";
      } else if (r?.fallback) aftermathError = `Orion's wording was unavailable${r.fallbackReason ? ` (${r.fallbackReason})` : ""}`;
    } catch (e) {
      // The verdict stands without the live wording; say why.
      aftermathError = e instanceof OrionError ? `${e.code}: ${e.message}` : String(e);
    }
    if (!aftermath) {
      aftermath = localAftermathSteps(input, model, v.pick);
      if (aftermath) aftermathSource = "orion-local";
    }
  }
  return { title: input.title, scores, ai: ai ?? null, ...v, model, aftermath, aftermathSource, ...(aftermathError ? { aftermathError } : {}) };
}
