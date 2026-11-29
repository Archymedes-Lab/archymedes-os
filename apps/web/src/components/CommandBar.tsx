"use client";

import { Dialog } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DecisionSummary, Member, Objective, TaskView } from "@archymedes/engine/api-types";
import { parseCommand } from "@archymedes/engine/command";
import type { Understanding } from "@archymedes/engine/intake";
import { runCommand } from "@/lib/commands";
import { useEnt, useGet } from "@/lib/client";
import { usePref } from "@/lib/prefs";
import { useSpeech } from "@/lib/speech";
import { tr, useT } from "@/lib/i18n";
import type { Nav, Page } from "./Shell";
import { NAV } from "./Shell";

interface Item {
  id: string;
  label: string;
  hint: string;
  kind: "run" | "think" | "page" | "task" | "decision" | "goal";
  act(): void | Promise<void>;
}

const EXAMPLES = ["should we raise prices on annual plans this quarter?", "add task call the ten largest renewals for Jordan due friday", "mark CMP-4 done: live on the pricing page", "block CMP-3 waiting on legal review", "note CMP-5: customers keep asking about annual pricing", "assign CMP-5 to Casey", "go to Decisions"];

export function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </svg>
  );
}

/** ⌘K: search everything, or type or say what should change. Every command is previewed first. */
export function CommandBar({ open, onOpenChange, nav, currentTaskId, listen, prefill = "" }: { open: boolean; onOpenChange(o: boolean): void; nav: Nav; currentTaskId: string | null; listen: boolean; prefill?: string }) {
  const { call, me } = useEnt();
  const { t, locale } = useT();
  const tasks = useGet<{ tasks: TaskView[] }>(open ? "/tasks" : null);
  const members = useGet<{ members: Member[] }>(open ? "/members" : null);
  const goals = useGet<{ objectives: Objective[] }>(open ? "/objectives" : null);
  const decisions = useGet<{ decisions: DecisionSummary[] }>(open ? "/decisions" : null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [autoRun, setAutoRun] = usePref("voice-autorun", false);
  const [, setIntake] = usePref("intake-text", "");
  const [dq, setDq] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(id);
  }, [q]);
  const input = useRef<HTMLInputElement>(null);
  const runRef = useRef<(text: string) => void>(() => undefined);
  const speech = useSpeech((text) => {
    setQ(text);
    setActive(0);
    if (autoRun) runRef.current(text);
  }, locale);


  const ctx = useMemo(
    () => ({
      now: new Date().toISOString(),
      meId: me.id,
      currentTaskId,
      tasks: (tasks.data?.tasks ?? []).map((t) => ({ id: t.id, key: t.key, title: t.title, status: t.status })),
      members: (members.data?.members ?? []).map((m) => ({ id: m.id, name: m.name })),
      goals: (goals.data?.objectives ?? []).map((g) => ({ id: g.id, name: g.name })),
      pages: NAV.map((n) => ({ id: n.id, label: n.label })),
    }),
    [tasks.data, members.data, goals.data, me.id, currentTaskId],
  );

  const execute = async (text: string) => {
    const p = parseCommand(text, ctx);
    if (!p.ok) {
      setFail(p.error);
      return;
    }
    setBusy(true);
    setFail(null);
    try {
      const r = await runCommand(call, p.command);
      if (r.go) {
        nav.go(r.go as Page);
        onOpenChange(false);
      } else if (r.openTask && (p.command.kind === "open" || p.command.kind === "create")) {
        onOpenChange(false);
        nav.openTask(r.openTask);
      } else {
        setDone(`${r.message} · ${p.summary}`);
        setQ("");
      }
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    runRef.current = (t) => void execute(t);
  });

  const parsed = q.trim() ? parseCommand(q, ctx) : null;
  // Not a command but a decision being weighed: let Orion read it, live.
  const decisionish = (t: string) => t.trim().length >= 8 && !parseCommand(t, ctx).ok && /^(should|shall|whether|do we|is it worth|thinking|considering|not sure|i'?m not sure|we'?re not sure|deciding|decide|maybe|what if|how (do|can|should) we)\b|\?\s*$|\s(or|vs|versus|instead of)\s/i.test(t.trim());
  const reading = useGet<Understanding>(open && decisionish(dq) ? `/understand?text=${encodeURIComponent(dq)}` : null).data;
  const needle = q.trim().toLowerCase();
  const items: Item[] = [];
  if (parsed?.ok && parsed.command.kind !== "go" && parsed.command.kind !== "open") items.push({ id: "run", label: parsed.summary, hint: t("cmd.run"), kind: "run", act: () => execute(q) });
  if (reading && decisionish(q) && reading.title)
    items.push({
      id: "think",
      label: t("cmd.think", { title: reading.title }),
      hint: [`${reading.stakes.level} stakes`, reading.goal ? reading.goal.name : "goal unclear", reading.connected.lessons.length ? `${reading.connected.lessons.length} lesson${reading.connected.lessons.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · "),
      kind: "think",
      act: () => {
        setIntake(q.trim());
        nav.go("decisions");
        onOpenChange(false);
      },
    });
  const match = (s: string) => !needle || s.toLowerCase().includes(needle);
  // Pages match their English name (what commands use) and their name in the reader's language.
  for (const n of NAV.filter((n) => match(n.label) || match(t(`nav.${n.id}`))).slice(0, needle ? 3 : 8)) items.push({ id: `p-${n.id}`, label: t(`nav.${n.id}`), hint: t("cmd.page"), kind: "page", act: () => (nav.go(n.id), onOpenChange(false)) });
  if (needle) {
    for (const t of (tasks.data?.tasks ?? []).filter((t) => match(`${t.key} ${t.title}`)).slice(0, 5)) items.push({ id: `t-${t.id}`, label: `${t.key} · ${t.title}`, hint: t.ownerName ?? tr("cmd.task"), kind: "task", act: () => (onOpenChange(false), nav.openTask(t.id)) });
    for (const d of (decisions.data?.decisions ?? []).filter((d) => match(d.title)).slice(0, 3)) items.push({ id: `d-${d.id}`, label: d.title, hint: t("cmd.decision"), kind: "decision", act: () => (onOpenChange(false), nav.openDecision(d.id)) });
    for (const g of (goals.data?.objectives ?? []).filter((g) => match(g.name)).slice(0, 2)) items.push({ id: `g-${g.id}`, label: g.name, hint: t("cmd.goal"), kind: "goal", act: () => (nav.go("goals"), onOpenChange(false)) });
  }
  const sel = Math.min(active, Math.max(0, items.length - 1));
  const looksLikeCommand = parsed && !parsed.ok && /^(add|create|new|mark|block|unblock|assign|give|move|set|drop|cancel|note|start|finish|complete|remind)\b/i.test(q.trim());

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="cmdk-overlay" />
        <Dialog.Content className="cmdk" aria-describedby="cmdk-help" onOpenAutoFocus={(e) => {
            e.preventDefault();
            setQ(prefill);
            setDone(null);
            setFail(null);
            input.current?.focus();
            if (listen && speech.supported) speech.start();
          }}
          onCloseAutoFocus={() => speech.stop()}
        >
          <Dialog.Title className="sr-only">{t("cmd.title")}</Dialog.Title>
          <div className="cmdk-bar">
            <svg className="cmdk-glass" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l4.5 4.5" />
            </svg>
            <input
              ref={input}
              className="cmdk-input"
              role="combobox"
              aria-expanded={items.length > 0}
              aria-controls="cmdk-list"
              aria-activedescendant={items[sel] ? `cmdk-${items[sel].id}` : undefined}
              aria-label={t("shell.search")}
              placeholder={speech.listening ? t("cmd.listening") : t("cmd.placeholder")}
              value={speech.listening && speech.interim ? speech.interim : q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
                setDone(null);
                setFail(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((a) => Math.min(items.length - 1, a + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => Math.max(0, a - 1));
                } else if (e.key === "Enter" && !busy) {
                  e.preventDefault();
                  if (items[sel]) void items[sel].act();
                  else if (q.trim()) void execute(q);
                }
              }}
            />
            {speech.supported && (
              <button type="button" className={`icon-btn cmdk-mic ${speech.listening ? "is-on" : ""}`} aria-pressed={speech.listening} aria-label={speech.listening ? t("cmd.stopListening") : t("shell.speak")} onClick={() => (speech.listening ? speech.stop() : speech.start())}>
                <MicIcon />
              </button>
            )}
            <kbd className="cmdk-kbd">Esc</kbd>
          </div>
          <div aria-live="polite" className="cmdk-status">
            {busy && <p className="cmdk-note">{t("cmd.working")}</p>}
            {done && <p className="cmdk-note cmdk-ok">✓ {done}</p>}
            {(fail ?? speech.error ?? (looksLikeCommand && !parsed.ok ? parsed.error : null)) && <p className="cmdk-note cmdk-err">{fail ?? speech.error ?? (parsed && !parsed.ok ? parsed.error : "")}</p>}
          </div>
          {items.length > 0 && (
            <ul id="cmdk-list" role="listbox" className="cmdk-list" aria-label={t("cmd.results")}>
              {items.map((it, i) => (
                <li key={it.id} id={`cmdk-${it.id}`} role="option" aria-selected={i === sel} className={`cmdk-item cmdk-${it.kind} ${i === sel ? "is-active" : ""}`} onMouseEnter={() => setActive(i)} onMouseDown={(e) => (e.preventDefault(), void it.act())}>
                  <span className="cmdk-label">{it.label}</span>
                  <span className="cmdk-hint">{it.kind === "run" ? `⏎ ${t("cmd.run")}` : it.kind === "think" ? `⏎ ${it.hint}` : it.hint}</span>
                </li>
              ))}
            </ul>
          )}
          {!q && !done && (
            <div className="cmdk-help" id="cmdk-help">
              <p className="cmdk-help-h">{t("cmd.examples")}</p>
              {locale !== "en" && <p className="cmdk-note">{t("cmd.englishOnly")}</p>}
              <ul>
                {EXAMPLES.map((x) => (
                  <li key={x}>
                    <button type="button" className="link" onClick={() => (setQ(x), input.current?.focus())}>
                      {x}
                    </button>
                  </li>
                ))}
              </ul>
              <details className="tech">
                <summary>{t("cmd.howH")}</summary>
                <p>{t("cmd.howBody")}</p>
                {speech.supported && (
                  <label className="tech-toggle">
                    <input type="checkbox" checked={autoRun} onChange={(e) => setAutoRun(e.target.checked)} /> {t("cmd.autorun")}
                  </label>
                )}
              </details>
            </div>
          )}
          {(q || done) && <span id="cmdk-help" className="sr-only">{t("cmd.keys")}</span>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
