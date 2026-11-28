import { describe, expect, it } from "vitest";
import type { AlternativeInput } from "@archymedes/engine/types";
import { badProbability, formCanEdit, fromDrafts, toDrafts } from "../src/lib/decision-form";

const sc = (key: string, probability: number, revenueMinor: number, actionCostMinor: number, extra: object = {}) => ({ key, label: key, probability, revenueMinor, actionCostMinor, ...extra });
const base: AlternativeInput = { id: "b", name: "No change", isBaseline: true, hypothesis: "", spendMinor: 0, timeToEffectDays: 0, assumptions: [], scenarios: [sc("down", 0.25, 1_000_00, 0), sc("base", 0.5, 2_000_00, 0), sc("up", 0.25, 3_000_00, 0)] };
// Listed in a different order from the baseline, with costs that differ by scenario and an explicit contribution.
const cand: AlternativeInput = {
  id: "a1",
  name: "Price rise",
  isBaseline: false,
  hypothesis: "h",
  spendMinor: 7_000,
  timeToEffectDays: 30,
  assumptions: [],
  scenarios: [sc("up", 1 / 3, 5_000_00, 600, { contributionBeforeCostMinor: 99_00 }), sc("down", 1 / 3, 1_500_00, 400), sc("base", 1 / 3, 2_500_00, 500)],
};
const ASOF = "2026-11-25T00:00:00.000Z";

describe("decision form round trip", () => {
  it("leaves every untouched figure exactly as it was, matching scenarios by key", () => {
    const { cands } = toDrafts([base, cand], 100);
    expect(cands[0].inc).toEqual(["500", "500", "2000"]); // extra revenue over the baseline, in the baseline's order
    expect(badProbability(cands)).toBe(-1);
    const [, out] = fromDrafts(cands, base, 100, ASOF, "author");
    expect(out.spendMinor).toBe(7_000);
    expect(out.timeToEffectDays).toBe(30);
    for (const s of cand.scenarios) expect(out.scenarios.find((x) => x.key === s.key)).toMatchObject({ probability: s.probability, revenueMinor: s.revenueMinor, actionCostMinor: s.actionCostMinor });
    expect(out.scenarios.find((x) => x.key === "up")!.contributionBeforeCostMinor).toBe(99_00);
  });

  it("a changed revenue clears the stale contribution; a changed cost applies to every scenario", () => {
    const { cands } = toDrafts([base, cand], 100);
    cands[0].inc = ["500", "500", "9000"];
    cands[0].cost = "10";
    const [, out] = fromDrafts(cands, base, 100, ASOF, "author");
    const up = out.scenarios.find((x) => x.key === "up")!;
    expect(up.revenueMinor).toBe(3_000_00 + 9_000_00);
    expect(up.contributionBeforeCostMinor).toBeNull();
    expect(out.scenarios.find((x) => x.key === "down")!.revenueMinor).toBe(1_500_00);
    expect(out.scenarios.every((x) => x.actionCostMinor === 1_000)).toBe(true);
    expect(out.spendMinor).toBe(1_000);
  });

  it("edited chances within rounding are scaled to exactly 100%; others are flagged", () => {
    const { cands } = toDrafts([base, cand], 100);
    cands[0].p = ["33.3", "33.3", "33.3"];
    const [, out] = fromDrafts(cands, base, 100, ASOF, "author");
    expect(out.scenarios.reduce((t, s) => t + s.probability!, 0)).toBeCloseTo(1, 12);
    cands[0].p = ["30", "30", "30"];
    expect(badProbability(cands)).toBe(0);
  });

  it("keeps all seven options, and refuses shapes the form cannot show", () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...cand, id: `a${i}` }));
    expect(formCanEdit([base, ...seven])).toBe(true);
    expect(toDrafts([base, ...seven], 100).cands).toHaveLength(7);
    expect(formCanEdit([base, ...seven, { ...cand, id: "a8" }])).toBe(false);
    expect(formCanEdit([base, { ...cand, scenarios: cand.scenarios.slice(0, 2) }])).toBe(false);
  });
});
