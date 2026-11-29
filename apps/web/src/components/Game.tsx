"use client";

import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { levelTitle, type ProgressView } from "@archymedes/engine/progress";
import { ago, useGet } from "@/lib/client";
import { useT } from "@/lib/i18n";
import { Sheet } from "./ui";

/** Header HUD: level, XP towards the next level, and the daily streak. */
export function Hud({ onOpen }: { onOpen(): void }) {
  const { data } = useGet<ProgressView>("/progress");
  if (!data) return null;
  const m = data.me;
  const pct = Math.round(((m.xp - m.floor) / Math.max(1, m.next - m.floor)) * 100);
  return (
    <button type="button" className="hud" onClick={onOpen} aria-label={`Level ${m.level}, ${m.xp} XP, ${m.next - m.xp} to level ${m.level + 1}${m.streak ? `, ${m.streak}-day streak` : ""}. Open progress`}>
      <span className="hud-lv" aria-hidden>
        <small>Lv</small>
        {m.level}
      </span>
      <span className="hud-bar" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
      {m.streak > 0 && (
        <span className="hud-streak" aria-hidden>
          <svg viewBox="0 0 24 24">
            <path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.6 1.2 2.6 2.5 3-.6-3 0-5.5 0-8z" />
          </svg>
          {m.streak}
        </span>
      )}
    </button>
  );
}

/** "+25 XP · Delivered with proof", and a level-up banner: feedback the moment work counts. */
export function XpToasts() {
  const { data } = useGet<ProgressView>("/progress");
  const prev = useRef<{ xp: number; level: number } | null>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string; big: boolean }[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    if (!data) return;
    const before = prev.current;
    prev.current = { xp: data.me.xp, level: data.me.level };
    if (!before || data.me.xp <= before.xp) return;
    const gained = data.me.xp - before.xp;
    const add: { id: number; text: string; big: boolean }[] = [{ id: ++seq.current, text: `+${gained} XP · ${data.recent[0]?.label ?? "Progress"}`, big: false }];
    if (data.me.level > before.level) add.push({ id: ++seq.current, text: `Level ${data.me.level} · ${levelTitle(data.me.level)}`, big: true });
    const ids = add.map((t) => t.id);
    // A toast is an event from outside React (the API), so state is set from this callback.
    queueMicrotask(() => setToasts((t) => [...t, ...add]));
    const timer = setTimeout(() => setToasts((t) => t.filter((x) => !ids.includes(x.id))), 3200);
    return () => clearTimeout(timer);
  }, [data]);
  return (
    <div className="xp-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`xp-toast ${t.big ? "xp-level" : ""}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function ProgressSheet({ open, onOpenChange }: { open: boolean; onOpenChange(o: boolean): void }) {
  const { data } = useGet<ProgressView>(open ? "/progress" : null);
  const m = data?.me;
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Progress" description="XP comes from work that moves a goal: proof, debriefs, approvals, reviewed results and real data.">
      {m && data && (
        <div className="prog">
          <div className="prog-head">
            <span className="prog-lv">
              <small>Level</small>
              {m.level}
            </span>
            <div className="prog-xp">
              <b>{m.xp} XP</b>
              <span className="hud-bar prog-bar" aria-hidden>
                <span style={{ width: `${Math.round(((m.xp - m.floor) / Math.max(1, m.next - m.floor)) * 100)}%` }} />
              </span>
              <span className="muted">
                {m.next - m.xp} XP to level {m.level + 1} · {m.todayXp} today{m.streak ? ` · ${m.streak}-day streak` : ""}
              </span>
            </div>
          </div>
          <h3 className="h-mini">Achievements</h3>
          <ul className="badges" aria-label="Achievements">
            {data.achievements.map((a) => (
              <li key={a.key} className={`badge ${a.earned ? "is-earned" : ""}`}>
                <span className="badge-ico" aria-hidden>
                  {a.earned ? "★" : "☆"}
                </span>
                <span className="badge-t">
                  <b>{a.label}</b>
                  <span>{a.earned ? `Earned ${ago(a.at!)}` : a.hint}</span>
                  {!a.earned && a.progress > 0 && (
                    <span className="hud-bar badge-bar" aria-hidden>
                      <span style={{ width: `${Math.round(a.progress * 100)}%` }} />
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <h3 className="h-mini">Team</h3>
          <ol className="board-team" aria-label="Team XP">
            {data.team.map((t, i) => (
              <li key={t.memberId} className={t.memberId === m.memberId ? "is-me" : ""}>
                <span className="bt-rank">{i + 1}</span>
                <span className="bt-name">{t.name}</span>
                <span className="muted">Lv {t.level}</span>
                <b>{t.xp} XP</b>
              </li>
            ))}
          </ol>
          {data.recent.length > 0 && (
            <>
              <h3 className="h-mini">Recent</h3>
              <ul className="xp-recent">
                {data.recent.map((r, i) => (
                  <li key={`${r.at}${i}`}>
                    <span>{r.label}</span>
                    <span className="muted">{ago(r.at)}</span>
                    <b>+{r.xp}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
          <details className="tech">
            <summary>How XP works</summary>
            <p>XP is computed from the audit trail, so it always matches what really happened. Proof of delivery, debriefs, approvals, verified deliveries and reviewed results earn the most. Adding tasks, notes or accepting recommendations earns a little and counts only a few times a day, so busywork never outscores results. Levels start at 0, 100, 300, 600 and 1,000 XP.</p>
          </details>
        </div>
      )}
    </Sheet>
  );
}

/** The one place to put anything in: always on screen, every input one click away. */
export function InputDock({ onTask, onCommand, onSpeak, onGo, inline = false }: { onTask(): void; onCommand(prefill: string): void; onSpeak(): void; onGo(page: "data" | "decisions" | "goals"): void; inline?: boolean }) {
  const { t } = useT();
  const items: { label: string; hint: string; act(): void }[] = [
    { label: t("dock.task"), hint: t("dock.taskHint"), act: onTask },
    { label: t("dock.note"), hint: t("dock.noteHint"), act: () => onCommand("note ") },
    { label: t("dock.speak"), hint: t("dock.speakHint"), act: onSpeak },
    { label: t("dock.import"), hint: t("dock.importHint"), act: () => onGo("data") },
    { label: t("dock.compare"), hint: t("dock.compareHint"), act: () => onGo("decisions") },
    { label: t("dock.goal"), hint: t("dock.goalHint"), act: () => onGo("goals") },
  ];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={inline ? "dock dock-inline" : "dock dock-float"} aria-label={t("dock.label")}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span className="dock-t">{t("dock.input")}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu dock-menu" side={inline ? "bottom" : "top"} align="end" sideOffset={10}>
          <DropdownMenu.Label className="menu-label">{t("dock.heading")}</DropdownMenu.Label>
          {items.map((it) => (
            <DropdownMenu.Item key={it.label} className="menu-item dock-item" onSelect={it.act}>
              <b>{it.label}</b>
              <small>{it.hint}</small>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
