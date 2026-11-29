"use client";

import type { TodayView } from "@archymedes/engine/api-types";
import type { ActivityItem } from "@archymedes/engine/activity";
import { date, goalStatus, goalStatusKey, metricValue, money, pct, STATE_LABEL, stateTone, useEnt, useGet } from "@/lib/client";
import type { Nav, Page } from "../Shell";
import { Button, Chip, Empty, ErrorLine, Explain, PageHead, Progress } from "../ui";
import { Compounding, GoalBullet, LoopChain } from "../viz";
import { PrimeDirective } from "../Directive";
import { Widgets } from "../Widgets";
import { SinceLastLooked, useLastSeen } from "../Activity";
import { usePref } from "@/lib/prefs";
import { formatNumber, useT, type Key } from "@/lib/i18n";
import { SharedContextBody, useSharedContext } from "../SharedContext";
import { STATUS_LABEL, statusTone } from "./Compass";
import { scheduleLabel } from "../TaskTimer";

/** What each first-cycle step earns (see engine progress REWARDS). */
const QUEST_XP: Record<string, number> = { data: 15, goal: 10, compare: 10, approve: 30, deliver: 25, learn: 40 };
const STEP_PAGE: Record<string, Page> = { data: "data", goal: "goals", team: "settings", compare: "decisions", approve: "decisions", deliver: "compass", learn: "learning" };
const WEAK_ACTION: Record<string, { text: Key; page: Page; button: Key; link: Key }> = {
  decisions: { text: "weak.decisions", page: "decisions", button: "weak.decisionsButton", link: "loop.decisions" },
  execution: { text: "weak.execution", page: "compass", button: "weak.executionButton", link: "loop.execution" },
  learning: { text: "weak.learning", page: "learning", button: "weak.learningButton", link: "loop.learning" },
};

export function TodayPage({ nav }: { nav: Nav }) {
  const { data, error } = useGet<TodayView>("/today");
  const shared = useSharedContext();
  const since = useLastSeen();
  const [game] = usePref("game", true);
  const { me } = useEnt();
  const { t, tn } = useT();
  if (error) return <ErrorLine error={error.message} />;
  if (!data) return <div className="loading">{t("common.loading")}</div>;
  const cur = data.profile.currency;
  const steps = data.gettingStarted;
  const doneSteps = steps.filter((s) => s.done).length;
  const loop = data.winning.loop;
  const goals = data.winning.goals;
  const weak = WEAK_ACTION[loop.weakest];
  const tUnassigned = t("today.unassigned");
  const nDecisions = tn("today.decisions", data.attention.length);
  const nTasks = tn("today.tasks", data.tasks.filter((x) => x.ownerId === me.id).length);
  const lede = data.revisits.length ? t("today.ledeRevisits", { decisions: nDecisions, tasks: nTasks, revisits: tn("today.pastDecisions", data.revisits.length) }) : t("today.lede", { decisions: nDecisions, tasks: nTasks });
  return (
    <>
      <PageHead index="01" title={t("today.title")} lede={<Briefing data={data} since={since} fallback={lede} />} />

      <PrimeDirective nav={nav} />

      <section className="win" aria-labelledby="win-h">
        <h2 id="win-h" className="sr-only">
          {t("today.chanceH")}
        </h2>
        {data.kpis.map((k) => {
          const g = goals.find((x) => x.objectiveId === k.objectiveId);
          return (
            <article key={k.objectiveId} className="win-goal">
              <span className="win-name">
                {k.name} {k.status === "active" && <Chip tone={goalStatus(g?.pWin).tone}>{goalStatus(g?.pWin).label}</Chip>}
              </span>
              <Explain text={t("today.pWinExplain")}>
                <button type="button" className="win-p" aria-label={t("today.pWinAria", { value: g?.pWin == null ? t("today.unknown") : pct(g.pWin) })}>
                  {g?.pWin === null || g?.pWin === undefined ? "—" : pct(g.pWin)}
                </button>
              </Explain>
              <span className="win-sub">{k.status === "draft" ? t("today.goalNotReady") : g?.initiatives ? tn("today.chanceInitiatives", g.initiatives, { trend: pct(g.pWinTrendOnly) }) : t("today.chanceTrend")}</span>
              {k.status === "active" && <GoalBullet baseline={k.baseline?.value ?? null} target={k.target.value} actual={k.actual} forecast={k.forecast} format={(v) => metricValue(v, k.unit, cur, true)} direction={k.direction} />}
              <span className="win-foot">
                <span>{t("today.now", { value: metricValue(k.actual, k.unit, cur, true) })}</span>
                <span>{t("today.target", { value: metricValue(k.target.value, k.unit, cur, true) })}</span>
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
            title: t("today.sinceH"),
            wide: true,
            children: <SinceLastLooked nav={nav} since={since} />,
          },
          {
            id: "loop",
            title: t("today.loopH"),
            wide: true,
            className: "sec-loop",
            children: (
              <>
                <LoopChain pD={loop.pD} pA={loop.pAgivenD} pL={loop.pLgivenDA} weakest={loop.weakest} />
                <div className="callout">
                  <p>
                    <b>{t("today.weakest", { link: t(weak.link) })}</b> {t(weak.text)}
                  </p>
                  <Button variant="primary" size="sm" onClick={() => nav.go(weak.page)}>
                    {t(weak.button)}
                  </Button>
                </div>
                <details className="tech">
                  <summary>{t("today.howCalc")}</summary>
                  <p>{t("today.howCalcBody", { good: loop.counts.goodDecisions, decided: loop.counts.decided, delivered: loop.counts.delivered, executed: loop.counts.executed, learned: loop.counts.learned, measurable: loop.counts.measurable })}</p>
                </details>
              </>
            ),
          },
          {
            id: "aftermath",
            title: t("today.aftermathH"),
            wide: true,
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("learning")}>
                {t("today.allResults")}
              </Button>
            ),
            children: <Aftermath data={data} nav={nav} />,
          },
          ...(doneSteps < steps.length
            ? [
                {
                  id: "cycle",
                  title: t("today.cycleH"),
                  wide: true,
                  aside: (
                    <span className="muted">{t("today.cycleDone", { done: doneSteps, total: steps.length })}</span>
                  ),
                  children: (
                    <>
                      <Progress value={doneSteps / steps.length} label={t("today.cycleProgress")} />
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
                                {t("common.start")}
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
            title: t("today.nextH"),
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("compass")}>
                {t("today.allTasks")}
              </Button>
            ),
            children:
              data.tasks.length === 0 ? (
                <Empty>{t("today.noTasks")}</Empty>
              ) : (
                <ul className="rows">
                  {data.tasks.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="row" onClick={() => nav.openTask(t.id)}>
                        <span className="row-key">{t.key}</span>
                        <span className="row-main">
                          <b>{t.title}</b>
                          <span className="muted">{[t.ownerName ?? tUnassigned, scheduleLabel(t), ...t.reasons.slice(0, 2)].filter(Boolean).join(" · ")}</span>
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
                  title: t("today.sharedH"),
                  aside: <span className="muted">{shared.context?.name ?? shared.project}{shared.revision != null ? ` · rev ${shared.revision}` : ""}</span>,
                  children: <SharedContextBody d={shared} />,
                },
              ]
            : []),
          {
            id: "compounding",
            title: t("today.compoundingH"),
            aside: (
              <Button variant="ghost" size="sm" onClick={() => nav.go("advantages")}>
                {t("nav.advantages")}
              </Button>
            ),
            children: (
              <>
                <Compounding cycles={data.defensibility.cycles} />
                <p className="note">
                  {tn("today.assets", data.defensibility.assets, { pairs: formatNumber(data.defensibility.decisionDataPairs) })}
                </p>
                <p className="note">
                  <b>{t("today.trackRecord")}</b> {data.trackRecord.summary}
                </p>
              </>
            ),
          },
          {
            id: "attention",
            title: t("today.attentionH"),
            children:
              data.attention.length === 0 ? (
                <Empty>{t("today.nothingWaiting")}</Empty>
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
                  title: t("today.blockersH"),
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
                  title: t("today.revisitsH"),
                  aside: <span className="muted">{data.revisits.length}</span>,
                  children: (
                    <ul className="rows">
                      {data.revisits.map((r) => (
                        <li key={r.outcomeId}>
                          <button type="button" className="row" onClick={() => nav.openDecision(r.decisionId)}>
                            <span className="row-main">
                              <b>{r.title}</b>
                              <span className="muted">
                                {r.next === "expand" ? t("today.expand") : t("today.revise")} · {r.lesson}
                              </span>
                            </span>
                            <span className={r.overdue ? "revisit-due" : "muted"}>{r.overdue ? t("today.overdue", { date: date(r.revisitOn) }) : t("today.revisit", { date: date(r.revisitOn) })}</span>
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

const NEXT_LABEL = { expand: "today.expand", revise: "today.revise", stop: "today.stop" } as const satisfies Record<string, Key>;

/** What happened after each decision: results against forecasts, lessons, and what to do next. */
function Aftermath({ data, nav }: { data: TodayView; nav: Nav }) {
  const tr = data.trackRecord;
  const cur = data.profile.currency;
  const pending = data.outcomes.filter((o) => o.status === "pending_review");
  const reviewed = data.outcomes.filter((o) => o.status !== "pending_review").slice(0, 3);
  const cal = data.defensibility.taskCalibration;
  const { t, tn } = useT();
  return (
    <div className="am">
      <div className="am-figs">
        <div className="am-fig">
          <span className="am-k">{t("am.reviewed")}</span>
          <b className="am-v">{data.outcomes.length - pending.length}</b>
          <span className="am-s">{pending.length ? t("am.waiting", { n: pending.length }) : t("am.noneWaiting")}</span>
        </div>
        <div className="am-fig">
          <span className="am-k">{t("am.delivered")}</span>
          <b className="am-v">{tr.realization == null ? "—" : pct(tr.realization)}</b>
          <span className="am-s">{tr.realization == null ? t("am.startReview") : t("am.ofForecast")}</span>
        </div>
        <div className="am-fig">
          <span className="am-k">{t("am.goalsHit")}</span>
          <b className="am-v">{tr.hitRate == null ? "—" : pct(tr.hitRate)}</b>
          <span className="am-s">{t("am.ofVerified")}</span>
        </div>
        <div className="am-fig">
          <span className="am-k">{t("am.forecasting")}</span>
          <b className="am-v am-bias">{tr.bias === "unknown" ? "—" : t(`am.bias.${tr.bias}`)}</b>
          <span className="am-s">{cal.n ? t("am.offBy", { n: cal.meanAbsError!.toFixed(1) }) : t("am.debrief")}</span>
        </div>
      </div>
      <p className="am-summary">{tr.summary}</p>
      {pending.length > 0 && (
        <div className="callout">
          <p>
            <b>{tn("am.pending", pending.length)}</b> {t("am.pendingWhy")}
          </p>
          <Button variant="primary" size="sm" onClick={() => nav.openDecision(pending[0].decisionId)}>
            {t("am.reviewNow")}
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
                  <span className="muted">{[o.next && t(NEXT_LABEL[o.next]), o.reviewRationale].filter(Boolean).join(" · ") || t("am.reviewedChip")}</span>
                </span>
                <span className="row-num">
                  {money(o.measurement.incrementalTotalMinor, cur)}
                  <small className="muted"> {t("am.vs", { value: money(o.predicted.evRevenueMinor, cur) })}</small>
                </span>
                <Chip tone={o.goalMet ? "good" : "warn"}>{o.goalMet ? t("am.goalMet") : t("am.missed")}</Chip>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.outcomes.length === 0 && <Empty>{t("am.empty")}</Empty>}
      <details className="tech">
        <summary>{t("am.howH")}</summary>
        <p>{t("am.howBody", { n: tr.n, effective: tr.effectiveN.toFixed(1), adjustment: tr.adjustment.toFixed(2) })}</p>
      </details>
    </div>
  );
}

/** The day in one line, written from the live state: the goal that needs attention, what changed, what is next. */
function Briefing({ data, since, fallback }: { data: TodayView; since: string; fallback: string }) {
  const changes = useGet<{ items: ActivityItem[] }>(`/activity?since=${encodeURIComponent(since)}`).data?.items.length ?? 0;
  const { t, tn } = useT();
  const worst = [...data.winning.goals].filter((g) => g.pWin != null).sort((a, b) => a.pWin! - b.pWin!)[0];
  const parts: string[] = [];
  if (worst) parts.push(t("brief.goal", { goal: worst.name, status: t(`brief.status.${goalStatusKey(worst.pWin)}`), pct: pct(worst.pWin) }));
  if (changes) parts.push(tn("brief.changes", changes));
  if (data.attention.length) parts.push(tn("brief.waiting", data.attention.length));
  if (data.revisits.length) parts.push(tn("brief.revisits", data.revisits.length));
  return <span aria-live="polite">{parts.length ? `${parts.join(" · ")}.` : fallback}</span>;
}
