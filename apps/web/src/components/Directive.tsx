"use client";

import type { DirectiveView, RecommendationView } from "@archymedes/engine/api-types";
import { date, useAction, useEnt, useGet } from "@/lib/client";
import type { Nav } from "./Shell";
import { Button, Chip, Empty, ErrorLine, Section } from "./ui";
import { STATUS_LABEL, statusTone } from "./pages/Compass";

/** The button says what will happen: a recommendation of each kind has its own verb. */
const VERB: Record<RecommendationView["kind"], string> = { setup: "Set it up", decide: "Start the comparison", pilot: "Plan the pilot", align: "Take it on", assign: "Assign", rebalance: "Move it", unblock: "Take it on", debrief: "Debrief", drop: "Drop it" };
const verb = (r: RecommendationView) => VERB[r.kind];
const KIND: Record<RecommendationView["kind"], string> = { setup: "Set up", decide: "Decide", pilot: "Pilot", align: "Priority", assign: "Assign", rebalance: "Rebalance", unblock: "Unblock", debrief: "Learn", drop: "Cut cost" };
const days = (n: number) => `${Math.round(n * 10) / 10} day${n === 1 ? "" : "s"}`;

function useRecAction(nav: Nav) {
  const { call } = useEnt();
  const { busy, error, run } = useAction();
  const accept = (r: RecommendationView) =>
    run(async () => {
      const res = await call<{ taskId: string | null }>("POST", `/directive/${r.key}/accept`, {});
      if ((r.action === "create" || r.action === "open") && res.taskId) nav.openTask(res.taskId);
    });
  const dismiss = (r: RecommendationView) => run(() => call("POST", `/directive/${r.key}/dismiss`, {}));
  return { busy, error, accept, dismiss };
}

/** The one thing this person should do next to reach the goals. */
export function PrimeDirective({ nav }: { nav: Nav }) {
  const { data } = useGet<DirectiveView>("/directive");
  const { busy, error, accept, dismiss } = useRecAction(nav);
  if (!data?.prime) return null;
  const p = data.prime;
  return (
    <section className="prime" aria-labelledby="prime-h">
      <span className="prime-label" id="prime-h">
        Your prime directive
      </span>
      {"task" in p ? (
        <>
          <h2 className="prime-title">{p.task.title}</h2>
          <p className="prime-why">
            {[p.task.goalName && `Moves “${p.task.goalName}”`, ...p.why, p.task.dueAt && `due ${date(p.task.dueAt)}`].filter(Boolean).join(" · ") || "Your highest-ranked open task."}
          </p>
          <div className="prime-actions">
            <Button variant="primary" onClick={() => nav.openTask(p.task.id)}>
              {p.task.status === "todo" ? "Start" : "Open"} {p.task.key}
            </Button>
            <Chip tone={statusTone(p.task.status)}>{STATUS_LABEL[p.task.status]}</Chip>
          </div>
        </>
      ) : (
        <>
          <h2 className="prime-title">{p.recommendation.title}</h2>
          <p className="prime-why">{p.recommendation.why}</p>
          <div className="prime-actions">
            <Button variant="primary" disabled={busy} onClick={() => accept(p.recommendation)}>
              {verb(p.recommendation)}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => dismiss(p.recommendation)}>
              Not now
            </Button>
            <span className="muted">Recommended by the system · you have no open tasks</span>
          </div>
        </>
      )}
      <ErrorLine error={error} />
    </section>
  );
}

/** What the system recommends adding, assigning or stopping, and who has room. */
export function Recommendations({ nav }: { nav: Nav }) {
  const { me, call } = useEnt();
  const { data, error: loadError } = useGet<DirectiveView>("/directive");
  const { busy, error, accept, dismiss } = useRecAction(nav);
  const bulk = useAction();
  if (loadError) return <ErrorLine error={loadError.message} />;
  if (!data) return null;
  const recs = data.recommendations;
  const assigns = recs.filter((r) => r.action === "assign").length;
  const lead = ["lead", "executive", "admin"].includes(me.role);
  const shown = recs.slice(0, 6);
  return (
    <div className="cols cols-rec">
      <Section
        title="Recommended to reach your goals"
        aside={
          <span className="rec-aside">
            <span className="muted">{data.learning.accepted + data.learning.dismissed ? `Learning from ${data.learning.accepted} accepted, ${data.learning.dismissed} dismissed` : "Ranked by goal risk, impact and effort"}</span>
            {lead && assigns > 1 && (
              <Button size="sm" disabled={bulk.busy} onClick={() => bulk.run(() => call("POST", "/directive/assign-all", {}))}>
                Assign all ({assigns})
              </Button>
            )}
          </span>
        }
      >
        {shown.length === 0 ? (
          <Empty>Nothing to add: the open work covers your goals.</Empty>
        ) : (
          <ul className="recs" aria-label="Recommendations">
            {shown.map((r) => (
              <li key={r.key} className="rec">
                <span className={`rec-kind rec-${r.kind}`}>{KIND[r.kind]}</span>
                <span className="rec-main">
                  <b>{r.title}</b>
                  <span className="rec-why">{r.why}</span>
                  <span className="rec-meta">
                    {[r.ownerName && (r.action === "assign" ? `to ${r.ownerName}` : `for ${r.ownerName}`), r.goalName, r.action === "create" && `impact ${r.impact}/5 · ${days(r.effortDays)}`, r.moat && r.action === "create" && "builds an advantage"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {me.role !== "auditor" && (
                  <span className="rec-actions">
                    <Button size="sm" variant={r.action === "drop" ? "secondary" : "primary"} disabled={busy} onClick={() => accept(r)} aria-label={`${verb(r)}: ${r.title}`}>
                      {verb(r)}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => dismiss(r)} aria-label={`Not now: ${r.title}`}>
                      Not now
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {recs.length > shown.length && <p className="note">{recs.length - shown.length} more after these.</p>}
        <ErrorLine error={error ?? bulk.error} />
      </Section>
      <Section title="Team load" aside={<span className="muted">{days(data.capacityDays)} a fortnight each</span>}>
        <ul className="load" aria-label="Team load">
          {data.capacity.map((c) => {
            const over = c.openDays > data.capacityDays;
            return (
              <li key={c.memberId} className={over ? "is-over" : ""}>
                <span className="load-name">{c.name}</span>
                <span className="load-bar" aria-hidden>
                  <span style={{ width: `${Math.min(100, (c.openDays / data.capacityDays) * 100)}%` }} />
                </span>
                <span className="load-n">
                  {days(c.openDays)}
                  {c.overdue ? ` · ${c.overdue} late` : ""}
                  {over ? " · over" : ""}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="note">
          {data.savedDays > 0 ? `${days(data.savedDays)} saved by dropping work that moved no goal.` : "Dropping work that moves no goal saves effort."}
          {data.freeableDays > 0 ? ` ${days(data.freeableDays)} more could be freed now.` : ""}
        </p>
      </Section>
    </div>
  );
}
