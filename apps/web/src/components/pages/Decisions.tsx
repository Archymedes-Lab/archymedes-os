"use client";

import { useMemo, useState } from "react";
import type { Understanding } from "@archymedes/engine/intake";
import { Intake } from "../Intake";
import type { BusinessProfile, Decision, DecisionDetail, DecisionSummary, Evaluation, Member, Objective } from "@archymedes/engine/api-types";
import type { Diagnosis } from "@archymedes/engine/aftermath";
import { minorDigits } from "@archymedes/engine/money";
import { exampleAlternatives, templateFor } from "@archymedes/engine/templates";
import type { AlternativeResult } from "@archymedes/engine/types";
import { ago, date, money, pct, STATE_LABEL, stateTone, useAction, useEnt, useGet } from "@/lib/client";
import type { Nav } from "../Shell";
import { Button, Chip, Empty, ErrorLine, Facts, Field, Figure, PageHead, Section, Select, Sheet, Tabs } from "../ui";
import { LifecycleRail, Meter, PredictedVsMeasured, RangeStrip, ScenarioChart, Tornado, WinBars } from "../viz";
import { Attachments } from "./Data";
import { decisionMemo, downloadText, slug } from "@/lib/memo";
import { badProbability, blank, formCanEdit, fromDrafts, probSum, toDrafts } from "@/lib/decision-form";
import type { Draft } from "@/lib/decision-form";

const DECIDE = ["lead", "executive", "admin"];
const GATE: Record<string, string> = { max_spend: "Over budget", max_loss_probability: "Too likely to lose money", max_downside_exposure: "Worst case too large", data_freshness: "Data out of date" };
const ORDER = ["Draft", "NeedsEvidence", "Evaluated", "AwaitingApproval", "Approved", "Executing", "DeliveryReview", "Measuring", "Debriefed", "Rejected", "Cancelled"];

export function DecisionsPage({ nav }: { nav: Nav }) {
  const { data, error } = useGet<{ decisions: DecisionSummary[] }>("/decisions");
  const { me, currency } = useEnt();
  const [filter, setFilter] = useState("open");
  const [creating, setCreating] = useState(false);
  const [drafted, setDrafted] = useState<Understanding["draft"] | null>(null);
  const list = (data?.decisions ?? []).filter((d) => filter === "all" || !["Debriefed", "Cancelled", "Rejected"].includes(d.state));
  const groups = useMemo(() => {
    const g = new Map<string, DecisionSummary[]>();
    for (const d of list) g.set(d.state, [...(g.get(d.state) ?? []), d]);
    return ORDER.filter((s) => g.has(s)).map((s) => [s, g.get(s)!] as const);
  }, [list]);
  if (error) return <ErrorLine error={error.message} />;
  return (
    <>
      <PageHead
        index="03"
        title="Decisions"
        lede="Orion compares each option with doing nothing and recommends the one most likely to meet the goal."
        actions={
          <>
            <Tabs label="Show" value={filter} onValueChange={setFilter} items={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} />
            {DECIDE.includes(me.role) && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                New decision
              </Button>
            )}
          </>
        }
      />
      <Intake nav={nav} canDraft={DECIDE.includes(me.role)} onDraft={setDrafted} />
      {!data ? (
        <div className="loading">Loading…</div>
      ) : groups.length === 0 ? (
        <Empty action={DECIDE.includes(me.role) ? <Button variant="primary" onClick={() => setCreating(true)}>Compare your first options</Button> : undefined}>No decisions yet.</Empty>
      ) : (
        <div className="board">
          {groups.map(([state, items]) => (
            <section key={state} className="board-col" aria-label={STATE_LABEL[state]}>
              <header>
                <Chip tone={stateTone(state)}>{STATE_LABEL[state]}</Chip>
                <span className="muted">{items.length}</span>
              </header>
              {items.map((d) => (
                <button key={d.id} type="button" className="card" onClick={() => nav.openDecision(d.id)}>
                  <b>{d.title}</b>
                  <span className="muted">{d.objectiveName}</span>
                  <span className="card-figs">
                    <span>{money(d.evContributionMinor, currency)}</span>
                    <span>{d.pGoal !== null ? `${pct(d.pGoal)} chance of target` : ""}</span>
                  </span>
                  <span className="muted">
                    {d.ownerName} · {ago(d.updatedAt)}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
      {creating && <NewDecision onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); nav.openDecision(id); }} />}
      {drafted && <NewDecision key={drafted.title} mode={{ kind: "intake", draft: drafted }} onClose={() => setDrafted(null)} onCreated={(id) => { setDrafted(null); nav.openDecision(id); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------

export function DecisionSheet({ id, onClose, nav }: { id: string; onClose(): void; nav: Nav }) {
  const { data, error } = useGet<DecisionDetail>(`/decisions/${id}`);
  const current = data?.decision.id === id ? data : null;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={current?.decision.title ?? "Decision"} description={current ? `${STATE_LABEL[current.decision.state]} · revision ${current.decision.revision} · ${current.objective.name}` : "Loading"} wide>
      <ErrorLine error={error?.message} />
      {/* Keyed by id so moving to a linked decision never carries over a half-filled form or the previous decision's buttons. */}
      {current && <DecisionBody key={id} detail={current} nav={nav} />}
    </Sheet>
  );
}

type Confirm = "approve" | "reject" | "request_evidence" | null;

function DecisionBody({ detail, nav }: { detail: DecisionDetail; nav: Nav }) {
  const { me, call } = useEnt();
  const d = detail.decision;
  const ev: Evaluation | undefined = detail.evaluations.find((e) => e.id === d.latestEvaluationId);
  const result = ev?.result ?? null;
  const currency = ev?.snapshot.currency ?? "USD";
  const { busy, error, run } = useAction();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<string | null>(null);
  const [rationale, setRationale] = useState("");
  const canDecide = DECIDE.includes(me.role);
  const chosen = result?.alternatives.find((a) => a.id === (d.chosenAlternativeId ?? result.recommendationId));
  const base = result?.alternatives.find((a) => a.isBaseline);
  const candidates = result?.alternatives.filter((a) => !a.isBaseline) ?? [];
  const ranked = candidates.filter((a) => a.rank !== null).sort((a, b) => a.rank! - b.rank!);
  const lo = Math.min(0, ...candidates.flatMap((a) => (a.range ? [a.range.minMinor] : [])));
  const hi = Math.max(0, ...candidates.flatMap((a) => (a.range ? [a.range.maxMinor] : [])));
  const outcome = detail.outcomes[0];
  const diagnosis: Diagnosis | undefined = outcome ? detail.aftermath[outcome.id] : undefined;
  const rec = result?.alternatives.find((a) => a.id === result.recommendationId);
  const [form, setForm] = useState<FormMode | null>(null);
  const members = useGet<{ members: Member[] }>("/members");
  const tr = detail.trackRecord;
  const memo = () => {
    const names = Object.fromEntries((members.data?.members ?? []).map((m) => [m.id, m.name]));
    downloadText(`${slug(d.title)}-memo.md`, decisionMemo(detail, { names }));
  };

  return (
    <div className="dec">
      <LifecycleRail state={d.state} history={d.history} />
      {detail.parent && (
        <p className="lineage">
          <span className="muted">Follows up on</span>{" "}
          <button type="button" className="link" onClick={() => nav.openDecision(detail.parent!.id)}>
            {detail.parent.title}
          </button>
        </p>
      )}
      {d.hypothesis && <p className="lede-l">{d.hypothesis}</p>}

      {result && result.status !== "failed" && (
        <div className="verdict">
          {rec && !rec.isBaseline ? (
            <p>
              <span className="muted">Orion recommends</span> <b>{rec.name}</b>
              {rec.pWin !== null && base?.pWin != null ? (
                <>
                  : <b>{pct(rec.pWin)}</b> chance of meeting the goal, against {pct(base.pWin)} if you do nothing.
                </>
              ) : (
                <>: highest expected profit gain among options that pass your policy.</>
              )}
            </p>
          ) : rec?.isBaseline ? (
            <p>
              <span className="muted">Orion recommends</span> <b>doing nothing</b>: no option beats the current course.
            </p>
          ) : (
            <p>
              <b>No option can be recommended.</b> {result.status === "needs_evidence" ? "Some figures are missing." : "Every option fails a policy check."}
            </p>
          )}
          {chosen && !chosen.isBaseline && detail.adjustedEvRevenueMinor !== null && (
            <p className="verdict-track">
              {tr.bias === "accurate" ? (
                <>
                  <span className="muted">Your track record backs this forecast.</span> {tr.summary}
                </>
              ) : (
                <>
                  <span className="muted">Adjusted for your track record:</span> <b>{money(detail.adjustedEvRevenueMinor, currency)}</b> expected extra revenue, against {money(chosen.evRevenueMinor, currency)} forecast. {tr.summary}
                </>
              )}
            </p>
          )}
        </div>
      )}

      <div className="figs figs-6">
        <Figure label={d.chosenAlternativeId ? "Chosen" : "Recommended"} value={chosen?.name ?? "—"} size="s" />
        <Figure label="Chance of winning" value={pct(chosen?.pWin ?? null)} sub={base?.pWin != null ? `${pct(base.pWin)} if nothing changes` : "needs a goal forecast"} explain="P(Win | π, E): chance the goal is met by its date if this option is taken, allowing for the team's delivery record." size="l" />
        <Figure label="Expected profit gain" value={money(chosen?.evContributionMinor, currency)} sub={`over ${d.horizonDays} days, after cost`} explain="The likelihood-weighted average extra profit against doing nothing, after the option's own cost." />
        <Figure label="Chance of losing money" value={pct(chosen?.pLoss ?? null)} sub={`limit ${pct(detail.policy.evaluation.maxLossProbability)}`} />
        <Figure label="Expected revenue" value={money(chosen?.evRevenueMinor, currency)} sub="extra vs doing nothing" />
        <Figure label="Lasting advantage" value={money(chosen?.moatPotentialMinor ?? null, currency)} sub="kept apart from money" explain="Chance the asset is created and kept × its value. Shown separately so it never inflates the money figures." />
      </div>

      <div className="actions">
        {canDecide && ["Draft", "NeedsEvidence", "Evaluated"].includes(d.state) && (
          <Button variant={d.state === "Evaluated" ? "secondary" : "primary"} disabled={busy} onClick={() => run(() => call("POST", `/decisions/${d.id}/evaluations`, {}))}>
            {d.state === "Evaluated" ? "Recalculate" : "Compare options"}
          </Button>
        )}
        {detail.canApprove && !confirm && (
          <>
            <Button variant="primary" onClick={() => setConfirm("approve")}>
              Approve
            </Button>
            <Button onClick={() => setConfirm("request_evidence")}>Ask for evidence</Button>
            <Button variant="danger" onClick={() => setConfirm("reject")}>
              Reject
            </Button>
          </>
        )}
        {d.state === "AwaitingApproval" && !detail.canApprove && <span className="muted">Waiting for an independent executive or finance approver.</span>}
        {detail.canEdit && ["Draft", "NeedsEvidence", "Evaluated"].includes(d.state) && formCanEdit(d.alternatives) && (
          <Button variant="ghost" onClick={() => setForm({ kind: "edit", decision: d })}>
            Edit options
          </Button>
        )}
        {detail.work.length > 0 && (
          <Button variant="ghost" onClick={() => nav.go("compass")}>
            Open in Compass
          </Button>
        )}
        <Button variant="ghost" onClick={memo}>
          Download memo
        </Button>
      </div>

      {confirm && ev && (
        <form
          className="confirm"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => call("POST", `/decisions/${d.id}/approvals`, { evaluationId: ev.id, verdict: confirm, reason }, { ifRevision: d.revision }))) {
              setConfirm(null);
              setReason("");
            }
          }}
        >
          <p>
            {confirm === "approve" ? "Approve" : confirm === "reject" ? "Reject" : "Ask for evidence on"} <b>{chosen?.name}</b>, revision {d.revision}. {confirm === "approve" && "Approval creates a Compass task with an owner and done-when criteria."}
          </p>
          <Field label="Reason" htmlFor="c-reason">
            <textarea id="c-reason" className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="actions">
            <Button type="submit" variant={confirm === "reject" ? "danger" : "primary"} disabled={busy || !reason.trim()}>
              {confirm === "approve" ? "Confirm approval" : confirm === "reject" ? "Confirm rejection" : "Send request"}
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <ErrorLine error={error} />

      {d.state === "Evaluated" && canDecide && result?.status === "complete" && (
        <form
          className="confirm"
          onSubmit={async (e) => {
            e.preventDefault();
            await run(() => call("POST", `/decisions/${d.id}/choose`, { alternativeId: choice ?? result.recommendationId, rationale }, { ifRevision: d.revision }));
          }}
        >
          <p>
            <b>Submit a choice for approval.</b> The forecast is recorded now, before anything happens.
          </p>
          <div className="choices" role="radiogroup" aria-label="Option">
            {candidates.map((a) => (
              <label key={a.id} className={`choice ${!a.eligible ? "is-gated" : ""}`}>
                <input type="radio" name="choice" disabled={!a.eligible} checked={(choice ?? result.recommendationId) === a.id} onChange={() => setChoice(a.id)} />
                <span>{a.name}</span>
                {a.id === result.recommendationId && <Chip tone="accent">Recommended</Chip>}
                {!a.eligible && <Chip tone="bad">Fails a policy check</Chip>}
              </label>
            ))}
          </div>
          <Field label="Why" htmlFor="c-why" hint={(choice ?? result.recommendationId) !== result.recommendationId ? "You are overriding the recommendation; your reason is recorded." : undefined}>
            <textarea id="c-why" className="input" rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || !rationale.trim() || !(choice ?? result.recommendationId)}>
            Submit for approval
          </Button>
        </form>
      )}

      {detail.lessons.length > 0 && (
        <Section title="What earlier decisions on this goal taught" aside={<span className="muted">{detail.lessons.length} reviewed</span>}>
          <ul className="rows">
            {detail.lessons.map((l) => (
              <li key={`${l.decisionId}-${l.at}`}>
                <button type="button" className="row" onClick={() => nav.openDecision(l.decisionId)}>
                  <span className="row-main">
                    <b>{l.title}</b>
                    <span>{l.lesson}</span>
                    <span className="muted">
                      {l.headline}
                      {l.next ? ` · next: ${NEXT_LABEL[l.next].toLowerCase()}` : ""}
                    </span>
                  </span>
                  <Chip tone={l.status === "verified" ? "good" : "bad"}>{l.status === "verified" ? "Verified" : "Disputed"}</Chip>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {result && result.status !== "failed" && (
        <>
          {result.alternatives.some((a) => a.pWin !== null) && (
            <Section title="Chance of meeting the goal, by option">
              <WinBars options={result.alternatives.filter((a) => a.pWin !== null).map((a) => ({ id: a.id, name: a.isBaseline ? "Do nothing" : a.name, pWin: a.pWin!, isBaseline: a.isBaseline, recommended: a.id === result.recommendationId, eligible: a.eligible }))} />
              <p className="note">Orion picks the option most likely to meet the goal: π* = argmax P(Win | π, E). Expected profit, risk and lasting advantage are shown alongside.</p>
            </Section>
          )}
          {detail.orion && <OrionVerdictView v={detail.orion} />}
          <Section title="Options side by side" aside={result.closeCall ? <Chip tone="warn">Close call</Chip> : null}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Option</th>
                    <th className="num">Chance of winning</th>
                    <th className="num">Expected profit</th>
                    <th>Chance of loss</th>
                    <th>Range</th>
                    <th className="num">Lasting advantage</th>
                    <th>Policy</th>
                  </tr>
                </thead>
                <tbody>
                  {result.alternatives.map((a) => (
                    <AltRow key={a.id} a={a} currency={currency} lo={lo} hi={hi} limit={detail.policy.evaluation.maxLossProbability} recommended={a.id === result.recommendationId} />
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <Section title="What could happen">
            <ScenarioChart alternatives={result.alternatives} currency={currency} />
            <p className="note">Each column is one outcome: width is how likely, height is profit gained (blue) or lost (red) against doing nothing. The line is the expected value.</p>
          </Section>
          {ranked[0] && result.sensitivities.length > 0 && (
            <Section title="What would change the recommendation">
              <Tornado items={result.sensitivities} ev={ranked[0].evContributionMinor!} runnerUp={ranked[1]?.evContributionMinor ?? 0} currency={currency} />
            </Section>
          )}
          {result.questions.length > 0 && (
            <Section title="Open questions">
              <ol className="qlist">
                {result.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
            </Section>
          )}
        </>
      )}

      <Section title="Aftermath" aside={outcome ? <Chip tone={outcome.status === "verified" ? "good" : outcome.status === "disputed" ? "bad" : "warn"}>{outcome.status === "pending_review" ? "Awaiting review" : outcome.status === "verified" ? "Verified" : "Disputed"}</Chip> : null}>
        {outcome ? (
          <>
            {diagnosis && (
              <div className={`diagnosis diagnosis-${diagnosis.tone}`}>
                <p className="diagnosis-h">{diagnosis.headline}</p>
                {diagnosis.detail && <p>{diagnosis.detail}</p>}
              </div>
            )}
            <PredictedVsMeasured
              currency={currency}
              rows={[
                {
                  label: "Revenue gained",
                  predicted: { ev: outcome.predicted.evRevenueMinor, ...(chosen?.scenarios.length ? { min: Math.min(...chosen.scenarios.map((s) => s.deltaRevenueMinor)), max: Math.max(...chosen.scenarios.map((s) => s.deltaRevenueMinor)) } : {}) },
                  measured: { value: outcome.measurement.incrementalTotalMinor, low: outcome.measurement.ci95 ? outcome.measurement.ci95.lowMinor * outcome.measurement.treatedN : null, high: outcome.measurement.ci95 ? outcome.measurement.ci95.highMinor * outcome.measurement.treatedN : null },
                },
              ]}
            />
            <Facts
              rows={[
                ["Forecast before acting", `${money(outcome.predicted.evRevenueMinor, currency)} · ${pct(outcome.predicted.pGoal)} chance of the action target`],
                ["What happened", `${money(outcome.measurement.incrementalTotalMinor, currency, { signed: true })} · ${outcome.goalMet ? "target met" : "target missed"}`],
                ["How it was measured", outcome.measurement.confidenceLabel],
                ["Lesson", outcome.reviewRationale ?? "Awaiting review"],
                ["Next", outcome.next ? `${NEXT_LABEL[outcome.next]}${outcome.revisitOn ? ` · revisit ${date(outcome.revisitOn)}` : ""}` : "—"],
              ]}
            />
            {detail.followUps.length > 0 ? (
              <div className="followups">
                <span className="muted">Follow-up decisions</span>
                {detail.followUps.map((f) => (
                  <button key={f.id} type="button" className="link" onClick={() => nav.openDecision(f.id)}>
                    {f.title} <Chip tone={stateTone(f.state)}>{STATE_LABEL[f.state]}</Chip>
                  </button>
                ))}
              </div>
            ) : (
              outcome.status !== "pending_review" &&
              outcome.next !== "stop" &&
              canDecide && (
                <div className="callout">
                  <p>
                    <b>{outcome.next === "expand" ? "Expand it." : "Try a revised version."}</b> Start a follow-up decision from these options, with the lesson attached, so the next forecast builds on this one.
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      formCanEdit(d.alternatives)
                        ? setForm({ kind: "followUp", parent: d, lesson: outcome.reviewRationale, next: outcome.next })
                        : void run(async () => {
                            // Options the form cannot show are carried over exactly; Orion asks for anything out of date.
                            const r = await call<{ decision: { id: string } }>("POST", "/decisions", { objectiveId: d.objectiveId, title: `${d.title}: follow-up`, hypothesis: d.hypothesis, horizonDays: d.horizonDays, cohortSize: d.cohortSize, alternatives: d.alternatives, followUpOf: d.id });
                            nav.openDecision(r.decision.id);
                          })
                    }
                  >
                    Start follow-up decision
                  </Button>
                </div>
              )
            )}
          </>
        ) : (
          <p className="note">{["Executing", "DeliveryReview", "Measuring"].includes(d.state) ? "The forecast is locked in. Once delivery is verified, measure the result in Learning and compare it here." : "After approval and delivery, what actually happened is compared with this forecast."}</p>
        )}
      </Section>

      {ev && (
        <Section title="Record">
          <Facts
            rows={[
              ["Forecast fingerprint", <code key="h">{ev.inputHash.slice(0, 16)}…</code>],
              ["Calculated", `${date(ev.completedAt ?? ev.createdAt)} · ${ev.evaluatorVersion} · ranked by ${result?.rankedBy === "p_win" ? "chance of winning" : "expected profit"}`],
              ["Approvals", detail.approvals.length ? detail.approvals.map((a) => `${a.verdict.replace("_", " ")} by ${a.role}${a.active ? "" : " (superseded)"}`).join(" · ") : "—"],
              ["Compass", detail.work.length ? detail.work.map((w) => `${w.compassTaskId ?? "syncing"} · ${w.state.replace("_", " ")}`).join(" · ") : "—"],
            ]}
          />
        </Section>
      )}
      <Attachments kind="decision" id={d.id} />
      {form && (
        <NewDecision
          mode={form}
          onClose={() => setForm(null)}
          onCreated={(id) => {
            setForm(null);
            if (id !== d.id) nav.openDecision(id);
          }}
        />
      )}
    </div>
  );
}

const NEXT_LABEL: Record<string, string> = { expand: "Expand it", revise: "Revise it", stop: "Stop it" };

function AltRow({ a, currency, lo, hi, limit, recommended }: { a: AlternativeResult; currency: string; lo: number; hi: number; limit: number; recommended: boolean }) {
  return (
    <tr className={recommended ? "is-rec" : a.isBaseline ? "is-base" : ""}>
      <td>
        <b>{a.isBaseline ? "Do nothing" : a.name}</b>
        {recommended && !a.isBaseline && <Chip tone="accent">Recommended</Chip>}
      </td>
      <td className="num">{pct(a.pWin)}</td>
      <td className="num">{money(a.evContributionMinor, currency)}</td>
      <td>{a.pLoss !== null && !a.isBaseline ? <Meter value={a.pLoss} limit={limit} label="Chance of losing money" /> : "—"}</td>
      <td>{a.range && !a.isBaseline ? <RangeStrip min={a.range.minMinor} max={a.range.maxMinor} ev={a.evContributionMinor!} lo={lo} hi={hi} currency={currency} /> : "—"}</td>
      <td className="num">{money(a.moatPotentialMinor, currency)}</td>
      <td>
        {a.isBaseline ? "—" : a.gates.every((g) => g.passed) && a.complete ? <Chip tone="good">Passes</Chip> : a.gates.filter((g) => !g.passed).map((g) => <Chip key={g.key} tone="bad" title={g.detail}>{GATE[g.key]}</Chip>)}
        {!a.complete && <Chip tone="warn">Missing figures</Chip>}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------

type FormMode = { kind: "new" } | { kind: "intake"; draft: Understanding["draft"] } | { kind: "followUp"; parent: Decision; lesson: string | null; next: string | null } | { kind: "edit"; decision: Decision };

function NewDecision({ onClose, onCreated, mode = { kind: "new" } }: { onClose(): void; onCreated(id: string): void; mode?: FormMode }) {
  const { call, currency } = useEnt();
  const objectives = useGet<{ objectives: Objective[] }>("/objectives");
  // Only the business model is needed here; /me has it without computing the whole Today view.
  const me = useGet<{ profile: BusinessProfile }>("/me");
  const { busy, error, run } = useAction();
  const unit = 10 ** minorDigits(currency);
  const template = templateFor(me.data?.profile.businessModel ?? "subscription");
  const active = (objectives.data?.objectives ?? []).filter((o) => o.status === "active");
  const from = mode.kind === "followUp" ? mode.parent : mode.kind === "edit" ? mode.decision : null;
  const seeded = useMemo(() => (from ? toDrafts(from.alternatives, unit) : null), [from, unit]);
  const intake = mode.kind === "intake" ? mode.draft : null;
  const [title, setTitle] = useState(mode.kind === "followUp" ? `${mode.parent.title}: ${mode.next === "expand" ? "expand" : "revised"}` : mode.kind === "edit" ? mode.decision.title : (intake?.title ?? ""));
  const [hypothesis, setHypothesis] = useState(from?.hypothesis ?? intake?.hypothesis ?? "");
  const [objectiveId, setObjectiveId] = useState(from?.objectiveId ?? intake?.objectiveId ?? "");
  // From the intake: the options it read, with a cost only where one was said. Figures stay blank for the person to estimate.
  const [cands, setCands] = useState<Draft[]>(seeded?.cands ?? (intake?.options.length ? intake.options.map((o) => ({ ...blank(), name: o.name, hypothesis: o.hypothesis, cost: o.costMajor == null ? "" : String(o.costMajor) })) : [blank()]));
  const upd = (i: number, patch: Partial<Draft>) => setCands(cands.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const useExamples = () => {
    const alts = exampleAlternatives(template, new Date().toISOString(), Math.log10(unit)).filter((a) => !a.isBaseline).slice(0, 2);
    setTitle(`${template.objectiveName}: which option?`);
    setCands(alts.map((a) => ({ name: a.name, hypothesis: a.hypothesis ?? "", cost: String((a.scenarios[0].actionCostMinor ?? 0) / unit), p: a.scenarios.map((s) => String(Math.round((s.probability ?? 0) * 100))) as Draft["p"], inc: a.scenarios.map((s) => String((s.revenueMinor ?? 0) / unit)) as Draft["inc"], moat: a.moat?.mechanism ?? "" })));
  };
  const badProb = badProbability(cands);
  const submit = async () => {
    const asOf = new Date().toISOString();
    const base = seeded?.base ?? exampleAlternatives(template, asOf, Math.log10(unit), [])[0];
    const alternatives = fromDrafts(cands, base, unit, asOf, mode.kind === "followUp" ? "revised after the last cycle" : "decision author");
    await run(async () => {
      let id: string;
      if (mode.kind === "edit") {
        await call("PATCH", `/decisions/${mode.decision.id}`, { title, hypothesis, alternatives }, { ifRevision: mode.decision.revision });
        id = mode.decision.id;
      } else {
        const r = await call<{ decision: { id: string } }>("POST", "/decisions", {
          objectiveId,
          title,
          hypothesis: hypothesis || cands[0]?.hypothesis || "",
          horizonDays: from?.horizonDays ?? intake?.horizonDays ?? 90,
          cohortSize: from?.cohortSize ?? 100,
          alternatives,
          ...(mode.kind === "followUp" ? { followUpOf: mode.parent.id } : {}),
        });
        id = r.decision.id;
      }
      await call("POST", `/decisions/${id}/evaluations`, {});
      onCreated(id);
    });
  };
  const sheetTitle = mode.kind === "edit" ? "Edit options" : mode.kind === "followUp" ? "Follow-up decision" : "New decision";
  const sheetDesc =
    mode.kind === "edit"
      ? "Changing the options creates a new revision. Earlier approvals no longer apply, and Orion recalculates."
      : mode.kind === "followUp"
        ? "Starts from the last cycle's options. Adjust the figures to reflect what you learned; doing nothing is always included."
        : "List what you could do. Doing nothing is always included. Leave a figure blank if unknown — Orion will ask for it.";
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={sheetTitle} description={sheetDesc} wide>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode.kind === "intake" && (
          <div className="callout callout-quiet">
            <p>Drafted from what you described. Add the figures you know; leave the rest blank and Orion will ask.</p>
          </div>
        )}
        {mode.kind === "new" && (
          <div className="actions">
            <Button variant="ghost" size="sm" onClick={useExamples}>
              Fill with {template.label.toLowerCase()} examples
            </Button>
          </div>
        )}
        {mode.kind === "followUp" && mode.lesson && (
          <div className="callout callout-quiet">
            <p>
              <b>Last cycle&apos;s lesson:</b> {mode.lesson}
            </p>
          </div>
        )}
        <Field label="Decision" htmlFor="nd-title">
          <input id="nd-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What are you deciding?" />
        </Field>
        {mode.kind !== "new" && (
          <Field label="Why" htmlFor="nd-hyp" hint="What you expect to happen, and why.">
            <textarea id="nd-hyp" className="input" rows={2} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} />
          </Field>
        )}
        {mode.kind !== "edit" && (
          <Field label="Goal it serves" hint={active.length ? undefined : "Finish a goal's setup first (Goals)."}>
            <Select label="Goal it serves" value={objectiveId} onValueChange={setObjectiveId} options={active.map((o) => ({ value: o.id, label: o.name }))} />
          </Field>
        )}
        {cands.map((c, i) => (
          <fieldset key={i} className="option">
            <legend>Option {i + 1}</legend>
            <div className="grid-2">
              <Field label="Name" htmlFor={`nd-n${i}`}>
                <input id={`nd-n${i}`} className="input" value={c.name} onChange={(e) => upd(i, { name: e.target.value })} />
              </Field>
              <Field label={`Cost (${currency})`} htmlFor={`nd-c${i}`}>
                <input id={`nd-c${i}`} className="input" type="number" inputMode="decimal" value={c.cost} onChange={(e) => upd(i, { cost: e.target.value })} />
              </Field>
            </div>
            <table className="table table-tight">
              <thead>
                <tr>
                  <th>If it goes</th>
                  <th>Chance (%)</th>
                  <th>Extra revenue ({currency})</th>
                </tr>
              </thead>
              <tbody>
                {["Badly", "As expected", "Well"].map((label, k) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td>
                      <input className="input" type="number" aria-label={`Option ${i + 1} ${label} chance`} value={c.p[k]} onChange={(e) => upd(i, { p: c.p.map((x, j) => (j === k ? e.target.value : x)) as Draft["p"] })} />
                    </td>
                    <td>
                      <input className="input" type="number" aria-label={`Option ${i + 1} ${label} extra revenue`} value={c.inc[k]} onChange={(e) => upd(i, { inc: c.inc.map((x, j) => (j === k ? e.target.value : x)) as Draft["inc"] })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {badProb === i && <p className="field-error">The three chances add up to {Math.round(probSum(c))}%, not 100%.</p>}
            <Field label="What it leaves behind (optional)" htmlFor={`nd-m${i}`} hint="Something hard to copy: customer trust, an integration, better data.">
              <input id={`nd-m${i}`} className="input" value={c.moat} onChange={(e) => upd(i, { moat: e.target.value })} />
            </Field>
          </fieldset>
        ))}
        <div className="actions">
          {cands.length < 7 && <Button onClick={() => setCands([...cands, blank()])}>Add option</Button>}
          {cands.length > 1 && <Button variant="ghost" onClick={() => setCands(cands.slice(0, -1))}>Remove last option</Button>}
          <Button type="submit" variant="primary" disabled={busy || !title.trim() || !objectiveId || badProb >= 0}>
            {mode.kind === "edit" ? "Save and recalculate" : "Compare in Orion"}
          </Button>
        </div>
        <ErrorLine error={error} />
      </form>
    </Sheet>
  );
}

const ROBUST: Record<string, { label: string; tone: "good" | "warn" | "bad" | "neutral" }> = {
  robust: { label: "Robust lead", tone: "good" },
  moderate: { label: "Moderate lead", tone: "warn" },
  fragile: { label: "Fragile lead", tone: "bad" },
  tossup: { label: "Toss-up", tone: "bad" },
};

/** Orion's own engine on this decision: who leads, how firmly, how sure, and whether to decide now. */
function OrionVerdictView({ v }: { v: NonNullable<DecisionDetail["orion"]> }) {
  const max = Math.max(1, ...v.options.map((o) => Math.abs(o.high)), ...v.options.map((o) => Math.abs(o.low)));
  const pos = (x: number) => `${50 + (x / max) * 50}%`;
  const r = ROBUST[v.robustness.level] ?? { label: v.robustness.level, tone: "neutral" as const };
  return (
    <Section title="Orion's verdict" aside={<span className="verdict-chips"><Chip tone={r.tone}>{r.label}</Chip><Chip tone={v.stop.stop ? "good" : "warn"}>{v.stop.stop ? "Decide now" : "Learn one more thing"}</Chip></span>}>
      <ul className="jev" aria-label="Orion's score for each option">
        {v.options.map((o) => (
          <li key={o.id} className={o.id === v.leaderId ? "is-lead" : ""}>
            <span className="jev-name">{o.name}</span>
            <span className="jev-track" aria-hidden>
              <span className="jev-zero" />
              <span className="jev-band" style={{ left: pos(Math.min(o.low, o.high)), width: `${(Math.abs(o.high - o.low) / max) * 50}%` }} />
              <span className="jev-dot" style={{ left: pos(o.jev) }} />
            </span>
            <span className="jev-v">{o.jev.toFixed(1)}</span>
          </li>
        ))}
      </ul>
      <p className="note">
        <b>{v.stop.reason}</b> {v.robustness.summary}
      </p>
      {v.robustness.whatWouldChange.length > 0 && (
        <ul className="bullets">
          {v.robustness.whatWouldChange.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <details className="tech">
        <summary>How Orion scored this · confidence {Math.round(v.confidence.score * 100)}%</summary>
        <p>
          Orion&apos;s engine scores each option as a joint expected value over its scenarios on a −10 to +10 scale, weighting {v.factors.map((f) => `${f.label.toLowerCase()} ${Math.round(f.weight * 100)}%`).join(", ")}. Bars show the uncertainty band; the dot is the expected value. Robustness asks what would have to change for another option to lead; the stopping rule weighs the gap, the stakes and how reversible the leader is.
        </p>
        {v.confidence.reasons.length > 0 && (
          <ul className="bullets">
            {v.confidence.reasons.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
      </details>
    </Section>
  );
}
