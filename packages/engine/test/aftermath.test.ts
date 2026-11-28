/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally in tests */
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { adjustForecast, diagnoseOutcome, PRIOR_STRENGTH, trackRecord } from "../src/aftermath";
import type { Outcome } from "../src/api-types";
import { EnterpriseApi } from "../src/api";
import { baselineAlternative, leadFollowUpAlternative } from "../src/fixtures";
import { CO_A, seedState } from "./fixture-seed";

const scenarios = [
  { key: "down", label: "Downside", deltaRevenueMinor: 0 },
  { key: "base", label: "Base", deltaRevenueMinor: 600_000 },
  { key: "up", label: "Upside", deltaRevenueMinor: 1_100_000 },
];

describe("diagnoseOutcome", () => {
  it("names the closest scenario and how much of the forecast was realized", () => {
    const g = diagnoseOutcome({ measuredMinor: 550_000, predictedMinor: 520_000, scenarios, method: "random_holdout" });
    expect(g.realization).toBeCloseTo(550 / 520);
    expect(g.nearest?.key).toBe("base");
    expect(g.landing).toBe("within");
    expect(g.tone).toBe("good");
    expect(g.headline).toMatch(/^On forecast: 106%/);
  });

  it("flags a result outside every scenario as an underestimated downside or upside", () => {
    expect(diagnoseOutcome({ measuredMinor: -10_000, predictedMinor: 520_000, scenarios, method: "random_holdout" })).toMatchObject({ landing: "below", tone: "bad" });
    expect(diagnoseOutcome({ measuredMinor: 2_000_000, predictedMinor: 520_000, scenarios, method: "random_holdout" }).landing).toBe("above");
  });

  it("says whether the gap could be noise, and warns that before-and-after is not proof", () => {
    const noisy = diagnoseOutcome({ measuredMinor: 200_000, predictedMinor: 520_000, scenarios, ci95Total: { lowMinor: -100_000, highMinor: 600_000 }, method: "pre_post" });
    expect(noisy.forecastInsideInterval).toBe(true);
    expect(noisy.detail).toMatch(/may be noise/);
    expect(noisy.detail).toMatch(/descriptive/);
    const real = diagnoseOutcome({ measuredMinor: 200_000, predictedMinor: 520_000, scenarios, ci95Total: { lowMinor: 150_000, highMinor: 250_000 }, method: "random_holdout" });
    expect(real.forecastInsideInterval).toBe(false);
    expect(real.headline).toMatch(/^Short of forecast: 38%/);
  });

  it("landing is consistent with the scenario range for any measurement", () => {
    fc.assert(
      fc.property(fc.integer({ min: -5_000_000, max: 5_000_000 }), fc.integer({ min: 1, max: 5_000_000 }), (m, p) => {
        const g = diagnoseOutcome({ measuredMinor: m, predictedMinor: p, scenarios, method: "matched_cohort" });
        expect(g.landing).toBe(m < 0 ? "below" : m > 1_100_000 ? "above" : "within");
        expect(g.realization).toBeCloseTo(m / p);
      }),
    );
  });
});

const out = (i: number, predicted: number | null, measured: number, status: Outcome["status"] = "verified", method: Outcome["measurement"]["method"] = "random_holdout"): Outcome =>
  ({
    id: `o${i}`,
    decisionId: `d${i}`,
    status,
    predicted: { evRevenueMinor: predicted, evContributionMinor: null, pGoal: 0.5 },
    measurement: { method, incrementalTotalMinor: measured } as Outcome["measurement"],
    goalMet: measured >= 100,
    reviewedAt: `2026-0${(i % 9) + 1}-01T00:00:00.000Z`,
    createdAt: "2026-01-01T00:00:00.000Z",
  }) as Outcome;

describe("trackRecord", () => {
  it("without history it does not adjust", () => {
    const r = trackRecord([out(1, 1000, 500, "pending_review"), out(2, 1000, 500, "disputed")]);
    expect(r).toMatchObject({ n: 0, realization: null, adjustment: 1, bias: "unknown" });
  });

  it("shrinks toward no adjustment when there is little evidence", () => {
    const one = trackRecord([out(1, 1000, 500)]);
    expect(one.realization).toBeCloseTo(0.5);
    expect(one.adjustment).toBeCloseTo(1 - 0.5 * (1 / (1 + PRIOR_STRENGTH)));
    expect(one.bias).toBe("optimistic");
    const many = trackRecord(Array.from({ length: 30 }, (_, i) => out(i, 1000, 500)));
    expect(many.adjustment).toBeLessThan(one.adjustment);
    expect(many.adjustment).toBeGreaterThan(0.5);
    expect(adjustForecast(10_000, many)).toBe(Math.round(10_000 * many.adjustment));
  });

  it("weights causal evidence above before-and-after", () => {
    const r = trackRecord([out(1, 1000, 2000, "verified", "random_holdout"), out(2, 1000, 0, "verified", "pre_post")]);
    expect(r.realization!).toBeGreaterThan(1);
  });

  it("the adjustment always lies in [0, 2] and between 1 and the raw realization", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 1e7 }), fc.integer({ min: -1e7, max: 3e7 })), { minLength: 1, maxLength: 40 }), (xs) => {
        const r = trackRecord(xs.map(([p, m], i) => out(i, p, m)));
        expect(r.adjustment).toBeGreaterThanOrEqual(0);
        expect(r.adjustment).toBeLessThanOrEqual(2);
        const lo = Math.min(1, r.realization!);
        const hi = Math.max(1, r.realization!);
        expect(r.adjustment).toBeGreaterThanOrEqual(Math.max(0, lo) - 1e-9);
        expect(r.adjustment).toBeLessThanOrEqual(Math.min(2, hi) + 1e-9);
      }),
    );
  });
});

// ---------------------------------------------------------------------------

const ASOF = "2026-11-18T09:00:00.000Z";
let clock = Date.parse("2026-11-20T08:00:00.000Z");
const now = () => new Date(clock).toISOString();
let api: EnterpriseApi;
beforeEach(() => {
  clock = Date.parse("2026-11-20T08:00:00.000Z");
  api = new EnterpriseApi(seedState(now()), { now });
});
const ws = (w: string, path: string) => `/v1/workspaces/${w}${path}`;
const get = async (actor: string, path: string, w: string = CO_A.ws) => (await api.handle(actor, { method: "GET", path: ws(w, path) })) as any;
const post = async (actor: string, path: string, body: unknown, w: string = CO_A.ws) => (await api.handle(actor, { method: "POST", path: ws(w, path), body })) as any;

async function decide(title: string, followUpOf?: string) {
  const r = await post(CO_A.lead, "/decisions", { objectiveId: CO_A.objective, title, hypothesis: "h", horizonDays: 90, cohortSize: 420, alternatives: [baselineAlternative(ASOF), leadFollowUpAlternative(ASOF)], ...(followUpOf ? { followUpOf } : {}) });
  expect(r.status).toBe(201);
  return r.body.decision.id as string;
}

describe("Aftermath in the API", () => {
  it("every outcome carries a diagnosis, and the workspace has a track record from verified ones", async () => {
    const r = await get(CO_A.finance, "/outcomes");
    expect(r.body.outcomes.every((o: any) => typeof o.diagnosis.headline === "string")).toBe(true);
    expect(r.body.trackRecord.n).toBe(1); // the seeded win-back outcome; the pending one does not count
    expect(r.body.trackRecord.realization).toBeGreaterThan(0);
  });

  it("a new decision on the same goal shows past lessons and a forecast adjusted by the track record", async () => {
    const id = await decide("Shorter trial");
    await post(CO_A.lead, `/decisions/${id}/evaluations`, {});
    await api.runJobs();
    const d = (await get(CO_A.lead, `/decisions/${id}`)).body;
    expect(d.lessons.map((l: any) => l.decisionId)).toContain("dec-win-back");
    expect(d.lessons[0].lesson).toMatch(/Holdout/);
    expect(d.trackRecord.n).toBe(1);
    const ev = d.evaluations[0].result.alternatives.find((a: any) => a.id === d.evaluations[0].result.recommendationId).evRevenueMinor;
    expect(d.adjustedEvRevenueMinor).toBe(Math.round(ev * d.trackRecord.adjustment));
  });

  it("a decision's own outcome does not adjust its own forecast", async () => {
    const d = (await get(CO_A.lead, "/decisions/dec-win-back")).body;
    expect(d.trackRecord.n).toBe(0);
    expect(d.adjustedEvRevenueMinor).toBeNull();
    expect(Object.keys(d.aftermath)).toEqual(["out-win-back"]);
  });

  it("a due revisit shows on Today until someone starts the follow-up, which links both ways", async () => {
    expect((await get(CO_A.lead, "/today")).body.revisits).toEqual([]);
    clock += 28 * 86_400_000; // the seeded review asked to revisit in 30 days
    const due = (await get(CO_A.lead, "/today")).body.revisits;
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ decisionId: "dec-win-back", next: "expand", overdue: false });
    clock += 5 * 86_400_000;
    expect((await get(CO_A.lead, "/today")).body.revisits[0].overdue).toBe(true);

    const child = await decide("Win-back, second wave", "dec-win-back");
    expect((await get(CO_A.lead, "/today")).body.revisits).toEqual([]);
    expect((await get(CO_A.lead, `/decisions/${child}`)).body.parent).toEqual({ id: "dec-win-back", title: "Win-back offer for churned SMB" });
    expect((await get(CO_A.lead, "/decisions/dec-win-back")).body.followUps).toEqual([{ id: child, title: "Win-back, second wave", state: "Draft" }]);
  });

  it("a follow-up must point at a decision in the same workspace", async () => {
    const r = await post(CO_A.lead, "/decisions", { objectiveId: CO_A.objective, title: "x", hypothesis: "", horizonDays: 30, cohortSize: 10, alternatives: [baselineAlternative(ASOF), leadFollowUpAlternative(ASOF)], followUpOf: "dec-from-another-company" });
    expect(r.status).toBe(404);
  });
});
