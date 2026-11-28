import type { DecisionDetail } from "@archymedes/engine/api-types";
import { formatMoney, formatPct } from "@archymedes/engine/money";

const STATE: Record<string, string> = { Draft: "Draft", Evaluated: "Compared", NeedsEvidence: "Needs evidence", AwaitingApproval: "Awaiting approval", Approved: "Approved", Rejected: "Rejected", Executing: "In progress", DeliveryReview: "Delivery review", Measuring: "Measuring", Debriefed: "Learned", Cancelled: "Cancelled" };
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/**
 * A one-page decision memo in Markdown: the question, the options, Orion's
 * forecast before acting, the approvals and, once measured, what happened.
 * Meant for a board pack, an investor update or a team channel.
 */
export function decisionMemo(detail: DecisionDetail, opts: { names?: Record<string, string>; now?: Date } = {}): string {
  const d = detail.decision;
  const ev = detail.evaluations.find((e) => e.id === d.latestEvaluationId);
  const result = ev?.result ?? null;
  const cur = ev?.snapshot.currency ?? "USD";
  const m = (x: number | null | undefined, signed = false) => (x === null || x === undefined ? "—" : formatMoney(x, cur, { signed }));
  const p = (x: number | null | undefined) => formatPct(x ?? null, 0);
  const chosen = result?.alternatives.find((a) => a.id === (d.chosenAlternativeId ?? result.recommendationId));
  const rec = result?.alternatives.find((a) => a.id === result.recommendationId);
  const base = result?.alternatives.find((a) => a.isBaseline);
  const name = (id: string) => opts.names?.[id] ?? id;
  const L: string[] = [];
  L.push(`# ${d.title}`, "");
  L.push(`**Goal:** ${detail.objective.name}  `);
  L.push(`**Status:** ${STATE[d.state] ?? d.state} · revision ${d.revision} · owner ${name(d.ownerId)}  `);
  if (detail.parent) L.push(`**Follows up on:** ${detail.parent.title}  `);
  L.push(`**Prepared:** ${(opts.now ?? new Date()).toISOString().slice(0, 10)}`, "");
  if (d.hypothesis) L.push("## Why", "", d.hypothesis, "");

  L.push("## Recommendation", "");
  if (!result) L.push("Not yet compared in Orion.", "");
  else if (rec && !rec.isBaseline) {
    L.push(`Orion recommends **${rec.name}**${rec.pWin !== null && base?.pWin != null ? `: ${p(rec.pWin)} chance of meeting the goal, against ${p(base.pWin)} if nothing changes` : ""}.`);
    if (chosen && chosen.id !== rec.id) L.push("", `The team chose **${chosen.name}** instead. Reason recorded: ${d.rationale ?? "—"}`);
    else if (d.rationale) L.push("", `Reason for the choice: ${d.rationale}`);
    L.push("");
  } else if (rec?.isBaseline) {
    L.push("Orion recommends **doing nothing**: no option beats the current course.");
    if (chosen && !chosen.isBaseline) L.push("", `The team chose **${chosen.name}** instead. Reason recorded: ${d.rationale ?? "—"}`);
    L.push("");
  }
  else L.push("No option can be recommended yet.", "");

  if (result) {
    L.push("## Options", "", "| Option | Chance of winning | Expected profit | Chance of loss | Lasting advantage | Policy |", "| --- | ---: | ---: | ---: | ---: | --- |");
    for (const a of result.alternatives) {
      const policy = a.isBaseline ? "—" : a.complete && a.gates.every((g) => g.passed) ? "Passes" : a.complete ? `Fails: ${a.gates.filter((g) => !g.passed).map((g) => g.key).join(", ")}` : "Missing figures";
      L.push(`| ${cell(a.isBaseline ? "Do nothing" : a.name)}${a.id === result.recommendationId ? " (recommended)" : ""} | ${p(a.pWin)} | ${m(a.evContributionMinor)} | ${a.isBaseline ? "—" : p(a.pLoss)} | ${m(a.moatPotentialMinor)} | ${policy} |`);
    }
    L.push("");
    if (chosen) {
      L.push("## Forecast, recorded before acting", "");
      L.push(`- Expected extra revenue: ${m(chosen.evRevenueMinor)}`);
      L.push(`- Expected profit gain: ${m(chosen.evContributionMinor)} over ${d.horizonDays} days, after cost`);
      if (chosen.range) L.push(`- Range: ${m(chosen.range.minMinor, true)} to ${m(chosen.range.maxMinor, true)}`);
      L.push(`- Chance of losing money: ${p(chosen.pLoss)}`);
      if (detail.adjustedEvRevenueMinor !== null) L.push(`- Adjusted for the team's track record as of today: ${m(detail.adjustedEvRevenueMinor)} (${detail.trackRecord.summary})`);
      if (ev) L.push(`- Forecast fingerprint: \`${ev.inputHash.slice(0, 16)}\` (${ev.evaluatorVersion}); anyone can replay it from the recorded inputs`);
      L.push("");
    }
    const flips = result.sensitivities.filter((s) => s.flipsRanking);
    if (flips.length || result.questions.length) {
      L.push("## What would change the answer", "");
      for (const s of flips) L.push(`- ${s.label} could change which option ranks first.`);
      for (const q of result.questions) L.push(`- ${q}`);
      L.push("");
    }
  }

  if (detail.lessons.length) {
    L.push("## What earlier decisions on this goal taught", "");
    for (const l of detail.lessons) L.push(`- **${l.title}:** ${l.lesson} (${l.headline})`);
    L.push("");
  }

  const appr = detail.approvals.filter((a) => a.active);
  if (appr.length) {
    L.push("## Approvals", "");
    for (const a of appr) L.push(`- ${a.verdict.replace("_", " ")} by ${name(a.approverId)} (${a.role}) on ${a.createdAt.slice(0, 10)}: ${a.reason}`);
    L.push("");
  }

  if (detail.outcomes.length) {
    L.push("## Aftermath", "");
    for (const o of detail.outcomes) {
      const g = detail.aftermath[o.id];
      L.push(`- **${g?.headline ?? "Measured."}** ${g?.detail ?? ""}`.trim());
      L.push(`- Forecast ${m(o.predicted.evRevenueMinor)}; measured ${m(o.measurement.incrementalTotalMinor, true)} (${o.measurement.confidenceLabel}), ${o.windowStart.slice(0, 10)} to ${o.windowEnd.slice(0, 10)}.`);
      L.push(`- Review: ${o.status === "pending_review" ? "awaiting review" : `${o.status}. ${o.reviewRationale ?? ""}`}`.trim());
      if (o.next) L.push(`- Next: ${o.next}${o.revisitOn ? `, revisit on ${o.revisitOn}` : ""}.`);
    }
    if (detail.followUps.length) L.push(`- Follow-up decisions: ${detail.followUps.map((f) => `${f.title} (${STATE[f.state] ?? f.state})`).join("; ")}.`);
    L.push("");
  }
  L.push("---", "_Generated by Archymedes OS. Figures are forecasts recorded before acting and measurements taken after._", "");
  return L.join("\n");
}

export function downloadText(filename: string, text: string, type = "text/markdown"): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "decision";
