/* eslint-disable @typescript-eslint/no-explicit-any -- API responses are inspected structurally in tests */
import { describe, expect, it } from "vitest";
import { EnterpriseApi } from "../src/api";
import { annualPlanAlternative, baselineAlternative, leadFollowUpAlternative } from "../src/fixtures";
import { CO_A, seedState } from "./fixture-seed";

const ASOF = "2026-11-18T09:00:00.000Z";
const now = () => "2026-11-20T08:00:00.000Z";

describe("Orion's engine judges every evaluated decision", () => {
  it("adds Orion's JEV bands, robustness, confidence and stopping rule to the decision", async () => {
    const api = new EnterpriseApi(seedState(now()), { now });
    const call = (m: "GET" | "POST", p: string, body?: unknown) => api.handle(CO_A.lead, { method: m, path: `/v1/workspaces/${CO_A.ws}${p}`, ...(body ? { body } : {}) }) as Promise<any>;
    const d = (await call("POST", "/decisions", { objectiveId: CO_A.objective, title: "Lift trial conversion", hypothesis: "Faster follow-up.", horizonDays: 90, cohortSize: 420, alternatives: [baselineAlternative(ASOF), leadFollowUpAlternative(ASOF), annualPlanAlternative(ASOF)] })).body.decision;
    await call("POST", `/decisions/${d.id}/evaluations`, {});
    await api.runJobs();
    const v = (await call("GET", `/decisions/${d.id}`)).body.orion;
    expect(v.options).toHaveLength(3);
    expect(v.options[0].jev).toBeGreaterThanOrEqual(v.options[1].jev);
    for (const o of v.options) expect(o.low).toBeLessThanOrEqual(o.high);
    expect(["robust", "moderate", "fragile", "tossup"]).toContain(v.robustness.level);
    expect(v.confidence.score).toBeGreaterThanOrEqual(0);
    expect(v.confidence.score).toBeLessThanOrEqual(1);
    expect(typeof v.stop.stop).toBe("boolean");
    expect(v.stop.reason.length).toBeGreaterThan(5);
    // Deterministic: the same evaluation gives the same verdict.
    expect((await call("GET", `/decisions/${d.id}`)).body.orion).toEqual(v);
  });
});
