"use client";

import { useEffect, useState } from "react";
import type { TaskView } from "@archymedes/engine/api-types";
import { DEFAULT_REMIND_BEFORE, formatSchedule, formatTimeOfDay, localTimeZone, parseSchedule, validTimeZone, zoneCity } from "@archymedes/engine/schedule";
import { pace, timerState } from "@archymedes/engine/timer";
import { useAction, useEnt, useGet } from "@/lib/client";
import { Button, ErrorLine, Field, Section } from "./ui";

/**
 * Time on tasks: when a task happens (a time of day in a zone), how long it should take (an estimate made before
 * starting), and a timer whose state is derived from the task's log, so it survives reloads and other devices.
 * Rewards are for accuracy (finishing within 25% of the estimate), never for speed.
 */

/** A clock that ticks only while something runs; the tick is set from the interval callback, never in render. */
export function useTick(active: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [active, every]);
  return now;
}

export const clock = (minutes: number) => {
  const s = Math.max(0, Math.floor(minutes * 60));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

export const scheduleLabel = (t: Pick<TaskView, "scheduledAt">): string | null => (t.scheduledAt ? formatSchedule(t.scheduledAt) : null);

/** The timer in the task sheet: start/pause/stop, elapsed, the estimate and when it should finish. */
export function TaskTimer({ t, canEdit }: { t: TaskView; canEdit: boolean }) {
  const { call, me } = useEnt();
  const { busy, error, run } = useAction();
  const cal = useGet<{ calibration?: { effort?: { n: number; ratio: number | null } } }>("/tasks").data?.calibration?.effort;
  // Whether it runs comes from the log alone; the tick only moves the elapsed time.
  const logged = timerState(t.timeLog, 0);
  const now = useTick(logged.running);
  const st = timerState(t.timeLog, Math.max(now, logged.sessions.at(-1)?.start ?? 0));
  const p = pace(st, t.estimateMinutes, now);
  const [est, setEst] = useState(t.estimateMinutes ? String(t.estimateMinutes) : "");
  const tz = t.scheduledAt?.tz ?? localTimeZone();
  const mine = !st.running || st.by === me.id;
  const act = (action: "start" | "pause" | "stop") => run(() => call("POST", `/tasks/${t.id}/timer`, { action }));
  const open = t.status !== "done" && t.status !== "dropped";
  const ratio = p.ratio ?? 0;
  return (
    <Section title="Timer" aside={st.started ? <span className="muted">{Math.round(st.elapsedMinutes)} min logged</span> : undefined}>
      <div className={`timer ${st.running ? "is-running" : ""} ${p.overBy ? "is-over" : ""}`}>
        <span className="timer-clock" aria-hidden="true">
          {clock(st.elapsedMinutes)}
        </span>
        {/* Announced once a minute, not every second. */}
        <span className="sr-only" aria-live="polite">
          {st.running ? `Timer running: ${Math.floor(st.elapsedMinutes)} minutes${t.estimateMinutes ? ` of ${t.estimateMinutes}` : ""}.` : st.started ? `Timer paused at ${Math.floor(st.elapsedMinutes)} minutes.` : ""}
        </span>
        {t.estimateMinutes ? (
          <div className="timer-meter" role="progressbar" aria-label="Time against the estimate" aria-valuemin={0} aria-valuemax={t.estimateMinutes} aria-valuenow={Math.min(Math.round(st.elapsedMinutes), t.estimateMinutes)} aria-valuetext={`${Math.round(st.elapsedMinutes)} of ${t.estimateMinutes} minutes`}>
            <span style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }} />
          </div>
        ) : null}
        <span className="timer-pace">
          {p.overBy > 0
            ? `Over by ${p.overBy} min`
            : p.finishAt
              ? `On track to finish ~${formatTimeOfDay(p.finishAt, tz)} (${zoneCity(tz)})`
              : t.estimateMinutes
                ? `Estimate ${t.estimateMinutes} min`
                : "No estimate"}
        </span>
        {open && canEdit && (
          <span className="timer-actions">
            {!st.running && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => act("start")}>
                {st.started ? "Resume" : "Start"}
              </Button>
            )}
            {st.running && mine && (
              <Button size="sm" disabled={busy} onClick={() => act("pause")}>
                Pause
              </Button>
            )}
            {st.started && !st.stopped && mine && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("stop")}>
                Stop
              </Button>
            )}
          </span>
        )}
      </div>
      {open && canEdit && !st.started && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await run(() => call("POST", `/tasks/${t.id}`, { estimateMinutes: est ? Number(est) : null }));
          }}
        >
          <label className="sr-only" htmlFor={`est-${t.id}`}>
            Estimate in minutes
          </label>
          <input id={`est-${t.id}`} className="input" type="number" min={1} max={10080} inputMode="numeric" placeholder="Estimate (minutes)" value={est} onChange={(e) => setEst(e.target.value)} />
          <Button type="submit" size="sm" disabled={busy || (est === String(t.estimateMinutes ?? ""))}>
            Save estimate
          </Button>
        </form>
      )}
      <p className="note">
        {st.started ? "The estimate is fixed once work starts." : "Estimate before you start: finishing within 25% of it earns XP, faster or slower alike."}
        {cal && cal.n >= 2 && cal.ratio ? ` Your timed work runs ${cal.ratio.toFixed(1)}× your estimates (${cal.n} tasks).` : ""}
      </p>
      <ErrorLine error={error} />
    </Section>
  );
}

/** A compact chip for the top bar: your running timer, on every page; a tap opens the task. */
export function TimerChip({ onOpen }: { onOpen(taskId: string): void }) {
  const { me } = useEnt();
  const { data } = useGet<{ tasks: TaskView[] }>("/tasks");
  const t = data?.tasks.find((x) => {
    const st = timerState(x.timeLog, 0);
    return st.running && st.by === me.id;
  });
  const now = useTick(Boolean(t));
  if (!t) return null;
  const st = timerState(t.timeLog, now);
  const p = pace(st, t.estimateMinutes, now);
  return (
    <button type="button" className={`timer-chip ${p.overBy ? "is-over" : ""}`} onClick={() => onOpen(t.id)} aria-label={`Timer running on ${t.key} ${t.title}: ${Math.floor(st.elapsedMinutes)} minutes${t.estimateMinutes ? ` of ${t.estimateMinutes}` : ""}. Open the task`}>
      <span className="timer-dot" aria-hidden="true" />
      <span className="timer-chip-key" aria-hidden="true">
        {t.key}
      </span>
      <span className="timer-chip-clock" aria-hidden="true">
        {clock(st.elapsedMinutes)}
      </span>
    </button>
  );
}

const zones = (): string[] => {
  const all = (Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.("timeZone") ?? [];
  return all.length ? all : [localTimeZone()];
};

const LEADS = [0, 5, 10, 15, 30, 60, 120, 1440];

/** Date, time of day and zone for a task, shown plainly: "Wed 2 Dec, 14:30 (Singapore)". */
export function ScheduleEditor({ t, canEdit }: { t: TaskView; canEdit: boolean }) {
  const { call } = useEnt();
  const { busy, error, run, setError } = useAction();
  const [date, setDate] = useState(t.scheduledAt?.at.slice(0, 10) ?? "");
  const [time, setTime] = useState(t.scheduledAt?.at.slice(11, 16) ?? "");
  const [tz, setTz] = useState(t.scheduledAt?.tz ?? localTimeZone());
  const [lead, setLead] = useState(String(t.remindBefore ?? DEFAULT_REMIND_BEFORE));
  const label = scheduleLabel(t);
  const save = async () => {
    const s = parseSchedule({ at: `${date}T${time}`, tz });
    if (!s.ok) return setError(!date || !time ? "Pick a date and a time of day." : !validTimeZone(tz) ? "Pick a time zone from the list, e.g. Europe/Berlin." : s.message);
    await run(() => call("POST", `/tasks/${t.id}`, { scheduledAt: s.value, remindBefore: Number(lead) }));
  };
  return (
    <Section title="Scheduled" aside={label ? <span className="muted">{label}</span> : undefined}>
      {!canEdit ? (
        <p className="note">{label ?? "No time set."}</p>
      ) : (
        <form
          className="form schedule-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid-2">
            <Field label="Date" htmlFor={`sd-${t.id}`}>
              <input id={`sd-${t.id}`} className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Time of day" htmlFor={`st-${t.id}`}>
              <input id={`st-${t.id}`} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </div>
          <div className="grid-2">
            <Field label="Time zone" htmlFor={`sz-${t.id}`} hint={`Times are in ${zoneCity(tz)}'s clock.`}>
              <input id={`sz-${t.id}`} className="input" list={`zones-${t.id}`} value={tz} onChange={(e) => setTz(e.target.value)} autoComplete="off" />
              <datalist id={`zones-${t.id}`}>
                {zones().map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </Field>
            <Field label="Remind me" htmlFor={`sr-${t.id}`}>
              <select id={`sr-${t.id}`} className="input" value={lead} onChange={(e) => setLead(e.target.value)}>
                {LEADS.map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? "At the start" : m < 60 ? `${m} min before` : m === 1440 ? "A day before" : `${m / 60} h before`}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="actions">
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {t.scheduledAt ? "Update time" : "Schedule"}
            </Button>
            {t.scheduledAt && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await call("POST", `/tasks/${t.id}`, { scheduledAt: null });
                    setDate("");
                    setTime("");
                  })
                }
              >
                Clear
              </Button>
            )}
          </div>
        </form>
      )}
      <ErrorLine error={error} />
    </Section>
  );
}
