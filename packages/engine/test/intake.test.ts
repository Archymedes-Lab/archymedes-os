import { describe, expect, it } from "vitest";
import { understand } from "../src/intake";
import type { IntakeScope } from "../src/intake";
import { BUSINESS_TEMPLATES } from "../src/templates";

const tpl = BUSINESS_TEMPLATES[0];
const scope: IntakeScope = {
  now: "2026-11-25T08:00:00.000Z",
  currency: "USD",
  goals: [
    { id: "g-rev", name: "Improve net recurring revenue", metricName: "Recognized revenue", status: "active", pWin: 0.42, direction: "increase", deadline: "2027-03-31T00:00:00.000Z" },
    { id: "g-churn", name: "Cut churn below 3%", metricName: "Monthly churn", status: "active", pWin: 0.8, direction: "decrease", deadline: null },
  ],
  members: [{ id: "m1", name: "Casey Kim" }, { id: "m2", name: "Jordan Reyes" }],
  tasks: [{ id: "t1", key: "CMP-0003", title: "Draft annual pricing page", status: "doing" }],
  decisions: [{ id: "d1", title: "Annual-plan offer at renewal", hypothesis: "A modest annual-prepay discount converts monthly renewals.", state: "Debriefed", objectiveId: "g-rev" }],
  outcomes: [{ decisionId: "d1", decisionTitle: "Annual-plan offer at renewal", goalMet: true, next: "expand", lesson: "Discounts above 10% did not add conversions.", realization: 0.82 }],
  playbook: tpl.examples,
  interventionTargetMajor: tpl.interventionTargetMajor,
  shared: { priorities: [{ id: "p1", rank: 1, title: "Launch annual pricing for larger accounts" }], decisions: [] },
};

describe("Orion intake: vague words in, a decision out", () => {
  it("reads a hedged yes/no and finds what is at stake and what it touches", () => {
    const u = understand("hmm I'm not sure if we should raise prices 10% on annual plans this quarter, maybe $15k at stake", scope);
    expect(u.kind).toBe("yes_no");
    expect(u.title).toBe("Should we raise prices 10% on annual plans?");
    expect(u.options.map((o) => o.name)).toEqual(["Raise prices 10% on annual plans"]);
    expect(u.goal).toMatchObject({ id: "g-rev", matched: "metric" });
    expect(u.money).toMatchObject({ amountMajor: 15000, role: "at stake" });
    expect(u.horizon?.text).toBe("this quarter");
    expect(u.reversibility).toBe("hard");
    expect(u.stakes.level).toBe("high");
    expect(u.connected.lessons[0].text).toContain("Discounts above 10%");
    expect(u.connected.tasks.map((t) => t.key)).toEqual(["CMP-0003"]);
    expect(u.connected.priorities[0].title).toContain("annual pricing");
    expect(u.questions.map((q) => q.key)).not.toContain("goal");
  });
  it("splits a choice and always leaves doing nothing to the evaluator", () => {
    const u = understand("hire a second SDR or pay for an outbound agency", scope);
    expect(u.kind).toBe("choice");
    expect(u.options.map((o) => o.name)).toEqual(["Hire a second SDR", "Pay for an outbound agency"]);
    expect(u.draft.options).toHaveLength(2);
  });
  it("turns an open problem into options from the playbook and asks what else", () => {
    const u = understand("trial conversions are dropping", scope);
    expect(u.kind).toBe("open");
    expect(u.options.some((o) => o.source === "playbook")).toBe(true);
    expect(u.questions[0].key).toBe("goal"); // little at stake yet: one question, the most decisive
    expect(understand("trial conversions are dropping", scope, { goalId: "g-rev" }).questions.map((q) => q.key)).toContain("options");
  });
  it("asks instead of guessing, and fewer questions when little is at stake", () => {
    const u = understand("try a new onboarding email", scope);
    expect(u.money).toBeNull();
    expect(u.questions.length).toBeLessThanOrEqual(1);
    const vague = understand("should we do the thing", { ...scope, goals: [] });
    expect(vague.goal).toBeNull();
    expect(vague.questions[0].key).toBe("goal");
    expect(vague.clarity).toBeLessThan(0.5);
  });
  it("answers refine the reading", () => {
    const u = understand("launch a referral program", scope, { goalId: "g-churn", amountMajor: 4000, by: "in 6 weeks", options: ["Partner discounts"] });
    expect(u.goal).toMatchObject({ id: "g-churn", matched: "answer" });
    expect(u.money).toMatchObject({ amountMajor: 4000, role: "cost" });
    expect(u.horizon?.days).toBe(42);
    expect(u.options.map((o) => o.name)).toEqual(["Launch a referral program", "Partner discounts"]);
    expect(u.questions).toEqual([]);
    expect(u.draft).toMatchObject({ objectiveId: "g-churn", horizonDays: 42 });
  });
  it("strips every kind of hedge", () => {
    for (const t of ["not sure if we should raise prices", "wondering whether to raise prices", "we're debating whether we should maybe raise prices", "Should we raise prices?"]) expect(understand(t, scope).title).toBe("Should we raise prices?");
  });
  it("is deterministic", () => {
    expect(understand("raise prices or not", scope)).toEqual(understand("raise prices or not", scope));
    expect(understand("raise prices or not", scope).kind).toBe("yes_no");
  });
});
