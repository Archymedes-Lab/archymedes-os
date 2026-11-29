"use client";

import { useState } from "react";
import type { Member, Objective, TaskView } from "@archymedes/engine/api-types";
import { MOAT_KINDS } from "@archymedes/engine/api-types";
import { date, useAction, useEnt, useGet } from "@/lib/client";
import { usePref } from "@/lib/prefs";
import type { Nav } from "../Shell";
import { scheduleLabel } from "../TaskTimer";
import { Recommendations } from "../Directive";
import { Button, Chip, Empty, ErrorLine, Field, Figure, PageHead, Select, Sheet, Tabs } from "../ui";

export const STATUS_LABEL = { todo: "To do", doing: "Doing", blocked: "Blocked", done: "Done", dropped: "Dropped" } as const;
export const isOpen = (t: { status: TaskView["status"] }) => t.status !== "done" && t.status !== "dropped";
export const statusTone = (s: TaskView["status"]) => (s === "blocked" ? "bad" : s === "doing" ? "accent" : s === "done" ? "good" : "neutral");

export function CompassPage({ nav }: { nav: Nav }) {
  const { data, error } = useGet<{ tasks: TaskView[]; calibration: { n: number; meanAbsError: number | null; bias: number | null } }>("/tasks");
  const { me } = useEnt();
  const [tab, setTab] = useState("open");
  const [creating, setCreating] = useState(false);
  const [view, setView] = usePref<"list" | "board">("compass-view", "list");
  if (error) return <ErrorLine error={error.message} />;
  const tasks = data?.tasks ?? [];
  const lists: Record<string, TaskView[]> = {
    open: tasks.filter(isOpen),
    mine: tasks.filter((t) => isOpen(t) && t.ownerId === me.id),
    blocked: tasks.filter((t) => t.status === "blocked"),
    done: tasks.filter((t) => !isOpen(t)),
  };
  const shown = lists[tab];
  const cal = data?.calibration;
  return (
    <>
      <PageHead index="04" title="Compass" lede="Every piece of work has an owner, done-when criteria and proof of delivery. Ranked by Compass: cost of delay ÷ effort on Orion's beliefs, sharper with every debrief." actions={me.role !== "auditor" && <Button variant="primary" onClick={() => setCreating(true)}>New task</Button>} />
      <div className="figs figs-4">
        <Figure label="Open" value={lists.open.length} />
        <Figure label="Blocked" value={lists.blocked.length} sub={lists.blocked.length ? "unblock these first" : "none"} />
        <Figure label="Done" value={lists.done.length} />
        <Figure label="Impact forecast error" value={cal?.meanAbsError == null ? "—" : cal.meanAbsError.toFixed(1)} sub={cal?.n ? `${cal.n} debriefed · ${cal.bias! > 0 ? "underestimates" : cal.bias! < 0 ? "overestimates" : "unbiased"}` : "debrief done tasks to learn"} explain="Average gap between predicted and actual impact (1–5) on debriefed tasks. Lower is better." />
      </div>
      <Recommendations nav={nav} />
      <div className="view-bar">
        <div className="seg" role="group" aria-label="View">
          {(["list", "board"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === "list" ? "List" : "Board"}
            </button>
          ))}
        </div>
      </div>
      {view === "board" ? (
        <Board tasks={tasks} nav={nav} canEdit={me.role !== "auditor"} meId={me.id} role={me.role} />
      ) : (
      <>
      <Tabs label="Filter tasks" value={tab} onValueChange={setTab} items={[{ value: "open", label: "Open", count: lists.open.length }, { value: "mine", label: "Mine", count: lists.mine.length }, { value: "blocked", label: "Blocked", count: lists.blocked.length }, { value: "done", label: "Done", count: lists.done.length }]} />
      {!data ? (
        <div className="loading">Loading…</div>
      ) : shown.length === 0 ? (
        <Empty>{tab === "done" ? "Nothing finished yet." : "Nothing here."}</Empty>
      ) : (
        <ol className="tasks" aria-label="Tasks">
          {shown.map((t, i) => (
            <li key={t.id}>
              <button type="button" className="task" onClick={() => nav.openTask(t.id)}>
                <span className="task-rank">{tab === "done" ? (t.status === "dropped" ? "–" : "✓") : i + 1}</span>
                <span className="task-key">{t.key}</span>
                <span className="task-main">
                  <b>{t.title}</b>
                  <span className="task-reasons">
                    {t.reasons.map((r) => (
                      <span key={r} className="reason">
                        {r}
                      </span>
                    ))}
                    {t.goalName && <span className="reason reason-goal">{t.goalName}</span>}
                  </span>
                </span>
                <span className="task-owner">{t.ownerName ?? "Unassigned"}</span>
                <span className="task-due">{t.scheduledAt ? <span className="task-when">{scheduleLabel(t)}</span> : t.dueAt ? date(t.dueAt) : ""}</span>
                <Chip tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Chip>
              </button>
            </li>
          ))}
        </ol>
      )}
      </>
      )}
      <NewTask open={creating} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); nav.openTask(id); }} />
    </>
  );
}

export function NewTask({ open, onClose, onCreated, preset }: { open: boolean; onClose(): void; onCreated(id: string): void; preset?: { goalId?: string; title?: string } }) {
  const { call, me } = useEnt();
  const members = useGet<{ members: Member[] }>("/members");
  const goals = useGet<{ objectives: Objective[] }>("/objectives");
  const { busy, error, run } = useAction();
  const [title, setTitle] = useState(preset?.title ?? "");
  const [owner, setOwner] = useState(me.id);
  const [due, setDue] = useState("");
  const [goal, setGoal] = useState(preset?.goalId ?? "");
  const [impact, setImpact] = useState("3");
  const [effort, setEffort] = useState("1");
  const [doneWhen, setDoneWhen] = useState("");
  const [moatKind, setMoatKind] = useState("");
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="New task" description="What needs doing, who owns it, and how you will know it is done.">
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          await run(async () => {
            const r = await call<{ task: { id: string } }>("POST", "/tasks", { title, ownerId: owner || undefined, dueAt: due || undefined, goalId: goal || undefined, impact: Number(impact), effortDays: Number(effort) || 1, doneWhen: doneWhen.split("\n").map((x) => x.trim()).filter(Boolean), ...(moatKind ? { moat: { kind: moatKind, note: "", strength: 3 } } : {}) });
            setTitle("");
            setDoneWhen("");
            onCreated(r.task.id);
          });
        }}
      >
        <Field label="Task" htmlFor="nt-title">
          <input id="nt-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Start with a verb: Ship…, Call…, Fix…" />
        </Field>
        <div className="grid-2">
          <Field label="Owner">
            <Select label="Owner" value={owner} onValueChange={setOwner} options={(members.data?.members ?? []).map((m) => ({ value: m.id, label: m.name }))} />
          </Field>
          <Field label="Due" htmlFor="nt-due">
            <input id="nt-due" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <Field label="Goal it moves">
          <Select label="Goal it moves" value={goal} onValueChange={setGoal} options={(goals.data?.objectives ?? []).map((o) => ({ value: o.id, label: o.name }))} placeholder="None" />
        </Field>
        <div className="grid-2">
          <Field label="Expected impact">
            <Select label="Expected impact" value={impact} onValueChange={setImpact} options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: `${v} — ${["small", "modest", "medium", "large", "very large"][Number(v) - 1]}` }))} />
          </Field>
          <Field label="Effort (days)" htmlFor="nt-effort">
            <input id="nt-effort" className="input" type="number" min={0.5} step={0.5} value={effort} onChange={(e) => setEffort(e.target.value)} />
          </Field>
        </div>
        <Field label="Done when (one per line)" htmlFor="nt-dw">
          <textarea id="nt-dw" className="input" rows={3} value={doneWhen} onChange={(e) => setDoneWhen(e.target.value)} />
        </Field>
        <Field label="Leaves a lasting advantage?" hint="Ranked higher: work that compounds.">
          <Select label="Lasting advantage" value={moatKind} onValueChange={setMoatKind} options={MOAT_KINDS.map((k) => ({ value: k.kind, label: k.label }))} placeholder="No" />
        </Field>
        <ErrorLine error={error} />
        <Button type="submit" variant="primary" disabled={busy || !title.trim()}>
          Add task
        </Button>
      </form>
    </Sheet>
  );
}

const COLUMNS: { status: TaskView["status"]; label: string; hint: string }[] = [
  { status: "todo", label: "To do", hint: "" },
  { status: "doing", label: "Doing", hint: "" },
  { status: "blocked", label: "Blocked", hint: "Drop here to add the blocker" },
  { status: "done", label: "Done", hint: "Drop here to add proof" },
];

/** Drag cards between columns. Blocked and Done open the task, because they need a reason or proof. */
function Board({ tasks, nav, canEdit, meId, role }: { tasks: TaskView[]; nav: Nav; canEdit: boolean; meId: string; role: string }) {
  const { call } = useEnt();
  const { error, run } = useAction();
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const mayMove = (t: TaskView) => canEdit && !t.workId && isOpen(t) && (role !== "operator" || !t.ownerId || t.ownerId === meId);
  const drop = (status: TaskView["status"], id: string | null) => {
    const t = tasks.find((x) => x.id === (id || drag));
    setDrag(null);
    setOver(null);
    if (!t || t.status === status) return;
    if (status === "todo" || status === "doing") {
      void run(() => call("POST", `/tasks/${t.id}`, { status }));
      setNote(`${t.key} moved to ${STATUS_LABEL[status]}`);
    } else {
      setNote(status === "done" ? `Add proof of delivery to finish ${t.key}` : `Say what is blocking ${t.key}`);
      nav.openTask(t.id);
    }
  };
  return (
    <>
      <div className="board" aria-label="Task board">
        {COLUMNS.map((c) => {
          const col = tasks.filter((t) => t.status === c.status).slice(0, c.status === "done" ? 8 : 50);
          return (
            <section
              key={c.status}
              className={`board-col ${over === c.status ? "is-over" : ""}`}
              aria-label={`${c.label}, ${col.length}`}
              onDragOver={(e) => {
                if (!drag && !e.dataTransfer.types.includes("text/plain")) return;
                e.preventDefault();
                setOver(c.status);
              }}
              onDragLeave={() => setOver((o) => (o === c.status ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(c.status, e.dataTransfer.getData("text/plain"));
              }}
            >
              <h2 className="board-h">
                {c.label} <span className="tab-n">{col.length}</span>
              </h2>
              {drag && c.hint && <p className="board-hint">{c.hint}</p>}
              <ul className="board-list">
                {col.map((t) => (
                  <li key={t.id} draggable={mayMove(t)} onDragStart={(e) => (e.dataTransfer.setData("text/plain", t.id), (e.dataTransfer.effectAllowed = "move"), setDrag(t.id))} onDragEnd={() => (setDrag(null), setOver(null))} className={`card ${drag === t.id ? "is-dragging" : ""} ${mayMove(t) ? "is-movable" : ""}`}>
                    <button type="button" className="card-btn" onClick={() => nav.openTask(t.id)}>
                      <span className="card-key">{t.key}</span>
                      <b className="card-t">{t.title}</b>
                      <span className="card-meta">{[t.ownerName ?? "Unassigned", scheduleLabel(t), t.dueAt && date(t.dueAt), t.goalName].filter(Boolean).join(" · ")}</span>
                      {t.reasons[0] && <span className="reason">{t.reasons[0]}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {note}
      </p>
      <ErrorLine error={error} />
      <details className="tech">
        <summary>Using the board</summary>
        <p>Drag a card to another column. To do and Doing change at once; Blocked and Done open the task so you can say what is in the way or add proof of delivery. Work that delivers an approved decision moves through its delivery review instead. With a keyboard, open a card and change its status there, or press Ctrl+K and type “start CMP-4”.</p>
      </details>
    </>
  );
}
