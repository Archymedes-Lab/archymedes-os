"use client";

import type { TodayView } from "@archymedes/engine/api-types";
import type { ActivityItem } from "@archymedes/engine/activity";
import { date, goalStatus, metricValue, money, pct, STATE_LABEL, stateTone, useEnt, useGet } from "@/lib/client";
import type { Nav, Page } from "../Shell";
import { Button, Chip, Empty, ErrorLine, Explain, PageHead, Progress } from "../ui";
import { Compounding, GoalBullet, LoopChain } from "../viz";
import { PrimeDirective } from "../Directive";
import { Widgets } from "../Widgets";
import { SinceLastLooked, useLastSeen } from "../Activity";
import { usePref } from "@/lib/prefs";
import { SharedContextBody, useSharedContext } from "../SharedContext";
import { STATUS_LABEL, statusTone } from "./Compass";

/** What each first-cycle step earns (see engine progress REWARDS). */
const QUEST_XP: Record<string, number> = { data: 15, goal: 10, compare: 10, approve: 30, deliver: 25, learn: 40 };
const STEP_PAGE: Record<string, Page> = { data: "data", goal: "goals", team: "settings", compare: "decisions", approve: "decisions", deliver: "compass", learn: "learning" };
const WEAK_ACTION: Record<string, { text: string; page: Page; button: string }> = {
  decisions: { text: "Compare options against a measurable goal and record the forecast before approving.", page: "decisions", button: "Open decisions" },
  execution: { text: "Approved work is not being delivered with proof. Clear blockers and close tasks with evidence.", page: "compass", button: "Open Compass" },
  learning: { text: "Delivered work is not being reviewed. Compare outcomes with forecasts and record the lesson.", page: "learning", button: "Open learning" },
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
function lede(decisions: number, tasks: number, revisits: number): string {
  const base = `${plural(decisions, "decision")} and ${plural(tasks, "task")} waiting on you`;
  return revisits ? `${base}, and ${plural(revisits, "past decision")} due for another look.` : `${base}.`;
}

export function TodayPage({ nav }: { nav: Nav }) {
  const { data, error } = useGet<TodayView>("/today");
  const shared = useSharedContext();
  const since = useLastSeen();
  const [game] = usePref("game", true);
  const { me } = useEnt();
  if (error) return <ErrorLine error={error.message} />;
  if (!data) return <div className="loading">Loading…</div>;
  const cur = data.profile.currency;
  const steps = data.gettingStarted;
  const doneSteps = steps.filter((s) => s.done).length;
  const loop = data.winning.loop;
  const goals = data.winning.goals;
  const weak = WEAK_ACTION[loop.weakest];
  return (
    <>
      <PageHead index="01" title="Today" lede={<Briefing data={data} since={since} fallback={lede(data.attention.length, data.tasks.filter((t) => t.ownerId === me.id).length, data.revisits.length)} />} />

      <PrimeDirective nav={nav} />

      <section className="win" aria-labelledby="win-h">
        <h2 id="win-h" className="sr-only">
          Chance of winning
        </h2>
        {data.kpis.map((k) => {
          const g = goals.find((x) => x.objectiveId === k.objectiveId);
          return (
            <article key={k.objectiveId} className="win-goal">
              <span className="win-name">
                {k.name} {k.status === "active" && <Chip tone={goalStatus(g?.pWin).tone}>{goalStatus(g?.pWin).label}</Chip>}
              </span>
              <Explain text="P(Win | X): the chance this goal is met by its deadline — the data trend plus approved work, discounted by how reliably your team delivers.">
                <button type="button" className="win-p" aria-label={`Chance of winning ${g?.pWin == null ? "unknown" : pct(g.pWin)}. What does this mean?`}>
                  {g?.pWin === null || g?.pWin === undefined ? "—" : pct(g.pWin)}
                </button>
              </Explain>
              <span className="win-sub">{k.status === "draft" ? "Goal not ready — finish setup to measure it" : g?.initiatives ? `chance of winning · ${g.initiatives} initiative${g.initiatives === 1 ? "" : "s"} counted · trend alone ${pct(g.pWinTrendOnly)}` : "chance of winning on the current trend"}</span>
              {k.status === "active" && <GoalBullet baseline={k.baseline?.value ?? null} target={k.target.value} actual={k.actual} forecast={k.forecast} format={(v) => metricValue(v, k.unit, cur, true)} direction={k.direction} />}
              <span className="win-foot">
                <span>Now {metricValue(k.actual, k.unit, cur, true)}</span>
                <span>Target {metricValue(k.target.value, k.unit, cur, true)}</span>
              </span>
            </article>
          );
        })}
      </section>

      <Widgets
        layoutKey="today"
        items={[
          {
            id: "changes",
            title: "Since you last looked",
            wide: true,
            children: <SinceLastLooked nav={nav} since={since} />,
          },
          {
            id: "loop",
            title: "Winning = Good decisions × Effective execution × Continuous learning",
            wide: true,
            className: "sec-loop",
            children: (
              <>
                <LoopChain pD={loop.pD} pA={loop.pAgivenD} pL={loop.pLgivenDA} weakest={loop.weakest} />
                <div className="callout">
                  <p>
                    <b>Weakest link: {loop.weakest}.</b> {weak.text}
                  </p>
                  <Button variant="primary" size="sm" onClick={() => nav.go(weak.page)}>
                    {weak.button}
                  </Button>
                </div>
                <details className="tech">
                  <summary>How this is calculated</summary>
                  <p>
                    P(D) is the share of decisions made with a measurable goal, a baseline and a recorded forecast ({loop.counts.goodDecisions} of {loop.counts.decided}). P(A|D) is the share of approved work and tasks delivered with proof ({loop.counts.delivered} of {loop.counts.executed}). P(L|D,A) is the share of delivered work that was reviewed against its forecast ({loop.counts.learned} of {loop.counts.measurable}). Each is Laplace-smoothed, and winning is their product.
                  </p>
                </details>
              </>
            ),
          },
          {
            id: "aftermath",
            title: "Aftermath",
            wide: true,
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("learning")}>
                All results
              </Button>
            ),
            children: <Aftermath data={data} nav={nav} />,
          },
          ...(doneSteps < steps.length
            ? [
                {
                  id: "cycle",
                  title: "Your first cycle",
                  wide: true,
                  aside: (
                    <span className="muted">
                      {doneSteps} of {steps.length} done
                    </span>
                  ),
                  children: (
                    <>
                      <Progress value={doneSteps / steps.length} label="First cycle progress" />
                      <ol className="checklist">
                        {steps.map((s, i) => (
                          <li key={s.key} className={s.done ? "is-done" : s.key === steps.find((x) => !x.done)?.key ? "is-next" : ""}>
                            <span className="check-n" aria-hidden>
                              {s.done ? "✓" : String(i + 1).padStart(2, "0")}
                            </span>
                            <span className="check-t">
                              <b>
                                {s.label} {game && QUEST_XP[s.key] ? <span className="quest-xp">+{QUEST_XP[s.key]} XP</span> : null}
                              </b>
                              <span>{s.hint}</span>
                            </span>
                            {!s.done && (
                              <Button size="sm" onClick={() => nav.go(STEP_PAGE[s.key])}>
                                Start
                              </Button>
                            )}
                          </li>
                        ))}
                      </ol>
                    </>
                  ),
                },
              ]
            : []),
          {
            id: "next",
            title: "Next in Compass",
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("compass")}>
                All tasks
              </Button>
            ),
            children:
              data.tasks.length === 0 ? (
                <Empty>No open tasks.</Empty>
              ) : (
                <ul className="rows">
                  {data.tasks.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="row" onClick={() => nav.openTask(t.id)}>
                        <span className="row-key">{t.key}</span>
                        <span className="row-main">
                          <b>{t.title}</b>
                          <span className="muted">{[t.ownerName ?? "Unassigned", ...t.reasons.slice(0, 2)].join(" · ")}</span>
                        </span>
                        <Chip tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Chip>
                      </button>
                    </li>
                  ))}
                </ul>
              ),
          },
          ...(shared?.connected
            ? [
                {
                  id: "shared",
                  title: "Shared context",
                  aside: <span className="muted">{shared.context?.name ?? shared.project}{shared.revision != null ? ` · rev ${shared.revision}` : ""}</span>,
                  children: <SharedContextBody d={shared} />,
                },
              ]
            : []),
          {
            id: "compounding",
            title: "Advantage compounding",
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("advantages")}>
                Advantages
              </Button>
            ),
            children: (
              <>
                <Compounding cycles={data.defensibility.cycles} />
                <p className="note">
                  {data.defensibility.assets} lasting asset{data.defensibility.assets === 1 ? "" : "s"} · {data.defensibility.decisionDataPairs} forecast-and-outcome pairs of your own decision data.
                </p>
                <p className="note">
                  <b>Track record.</b> {data.trackRecord.summary}
                </p>
              </>
            ),
          },
          {
            id: "attention",
            title: "Decisions waiting on you",
            children:
              data.attention.length === 0 ? (
                <Empty>Nothing waiting on you.</Empty>
              ) : (
                <ul className="rows">
                  {data.attention.map((d) => (
                    <li key={d.id}>
                      <button type="button" className="row" onClick={() => nav.openDecision(d.id)}>
                        <span className="row-main">
                          <b>{d.title}</b>
                          <span className="muted">
                            {d.why} · {d.ownerName}
                          </span>
                        </span>
                        <span className="row-num">{money(d.evContributionMinor, cur)}</span>
                        <Chip tone={stateTone(d.state)}>{STATE_LABEL[d.state]}</Chip>
                      </button>
                    </li>
                  ))}
                </ul>
              ),
          },
          ...(data.blockers.length > 0
            ? [
                {
                  id: "blockers",
                  title: "Blockers",
                  children: (
                    <ul className="bullets">
                      {data.blockers.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                  ),
                },
              ]
            : []),
          ...(data.revisits.length > 0
            ? [
                {
                  id: "revisits",
                  title: "Due for another look",
                  aside: <span className="muted">{data.revisits.length}</span>,
                  children: (
                    <ul className="rows">
                      {data.revisits.map((r) => (
                        <li key={r.outcomeId}>
                          <button type="button" className="row" onClick={() => nav.openDecision(r.decisionId)}>
                            <span className="row-main">
                              <b>{r.title}</b>
                              <span className="muted">
                                {r.next === "expand" ? "Expand it" : "Revise it"} · {r.lesson}
                              </span>
                            </span>
                            <span className={r.overdue ? "revisit-due" : "muted"}>{r.overdue ? `Overdue since ${date(r.revisitOn)}` : `Revisit ${date(r.revisitOn)}`}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ),
                },
              ]
            : []),
        ]}
      />
    </>
  );
}

const NEXT_LABEL = { expand: "Expand it", revise: "Revise it", stop: "Stop it" } as const;

/** What happened after each decision: results against forecasts, lessons, and what to do next. */
function Aftermath({ data, nav }: { data: TodayView; nav: Nav }) {
  const tr = data.trackRecord;
  const cur = data.profile.currency;
  const pending = data.outcomes.filter((o) => o.status === "pending_review");
  const reviewed = data.outcomes.filter((o) => o.status !== "pending_review").slice(0, 3);
  const cal = data.defensibility.taskCalibration;
  return (
    <div className="am">
      <div className="am-figs">
        <div className="am-fig">
          <span className="am-k">Results reviewed</span>
          <b className="am-v">{data.outcomes.length - pending.length}</b>
          <span className="am-s">{pending.length ? `${pending.length} waiting for review` : "none waiting"}</span>
        </div>
        <div className="am-fig">
          <span className="am-k">Forecasts delivered</span>
          <b className="am-v">{tr.realization == null ? "—" : pct(tr.realization)}</b>
          <span className="am-s">{tr.realization == null ? "review a result to start" : "of what was forecast, measured"}</span>
        </div>
        <div className="am-fig">
          <span className="am-k">Goals hit</span>
          <b className="am-v">{tr.hitRate == null ? "—" : pct(tr.hitRate)}</b>
          <span className="am-s">of verified results</span>
        </div>
        <div className="am-fig">
          <span className="am-k">Forecasting</span>
          <b className="am-v am-bias">{tr.bias === "unknown" ? "—" : tr.bias}</b>
          <span className="am-s">{cal.n ? `task impact off by ${cal.meanAbsError!.toFixed(1)} on average` : "debrief tasks to calibrate"}</span>
        </div>
      </div>
      <p className="am-summary">{tr.summary}</p>
      {pending.length > 0 && (
        <div className="callout">
          <p>
            <b>
              {pending.length} result{pending.length === 1 ? "" : "s"} measured and waiting for review.
            </b>{" "}
            Reviewing earns the most XP and teaches Orion how far to trust the next forecast.
          </p>
          <Button variant="primary" size="sm" onClick={() => nav.openDecision(pending[0].decisionId)}>
            Review now
          </Button>
        </div>
      )}
      {reviewed.length > 0 && (
        <ul className="rows">
          {reviewed.map((o) => (
            <li key={o.id}>
              <button type="button" className="row" onClick={() => nav.openDecision(o.decisionId)}>
                <span className="row-main">
                  <b>{o.decisionTitle}</b>
                  <span className="muted">{[o.next && NEXT_LABEL[o.next], o.reviewRationale].filter(Boolean).join(" · ") || "Reviewed"}</span>
                </span>
                <span className="row-num">
                  {money(o.measurement.incrementalTotalMinor, cur)}
                  <small className="muted"> vs {money(o.predicted.evRevenueMinor, cur)}</small>
                </span>
                <Chip tone={o.goalMet ? "good" : "warn"}>{o.goalMet ? "Goal met" : "Missed"}</Chip>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.outcomes.length === 0 && <Empty>No results yet. When approved work is delivered, its result is measured here against the forecast.</Empty>}
      <details className="tech">
        <summary>How the track record works</summary>
        <p>
          Each verified result pairs a forecast with what was measured, weighted by how strong the measurement is. Realization is measured ÷ forecast across those pairs ({tr.n} so far, {tr.effectiveN.toFixed(1)} after weighting). New forecasts in Orion are multiplied by {tr.adjustment.toFixed(2)}: your realization pulled toward 1 until there is enough evidence to trust it.
        </p>
      </details>
    </div>
  );
}

/** The day in one line, written from the live state: the goal that needs attention, what changed, what is next. */
function Briefing({ data, since, fallback }: { data: TodayView; since: string; fallback: string }) {
  const changes = useGet<{ items: ActivityItem[] }>(`/activity?since=${encodeURIComponent(since)}`).data?.items.length ?? 0;
  const worst = [...data.winning.goals].filter((g) => g.pWin != null).sort((a, b) => a.pWin! - b.pWin!)[0];
  const parts: string[] = [];
  if (worst) parts.push(`${worst.name} is ${goalStatus(worst.pWin).label.toLowerCase()} (${pct(worst.pWin)})`);
  if (changes) parts.push(`${changes} change${changes === 1 ? "" : "s"} since you last looked`);
  if (data.attention.length) parts.push(`${data.attention.length} decision${data.attention.length === 1 ? "" : "s"} waiting on you`);
  if (data.revisits.length) parts.push(`${data.revisits.length} past decision${data.revisits.length === 1 ? "" : "s"} due for another look`);
  return <span aria-live="polite">{parts.length ? `${parts.join(" · ")}.` : fallback}</span>;
}
