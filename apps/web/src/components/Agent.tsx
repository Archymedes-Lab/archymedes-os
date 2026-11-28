"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { converse, type AgentEvent, type ModelReply } from "@archymedes/engine/agent/loop";
import type { AgentMessage } from "@archymedes/engine/agent/protocol";
import { importVaultRevenue, type AgentPort, type Page } from "@archymedes/engine/agent/tools";
import { useEnt, useGet } from "@/lib/client";
import { usePref } from "@/lib/prefs";
import { useSpeech } from "@/lib/speech";
import { MicIcon } from "./CommandBar";
import { Button, ErrorLine, Sheet } from "./ui";

/**
 * Talk to the OS and things move. The conversation runs here, in the browser, where the workspace lives: each
 * model step goes to /api/agent (which holds the key and fixes the model, prompt and tools), and every tool runs
 * against the same engine API the screens use, so screens refresh as the agent works. Consequential steps wait
 * for one tap. Once a day, opening the OS starts a short review that moves things forward.
 */

type Line =
  | { id: number; kind: "you"; text: string }
  | { id: number; kind: "agent"; text: string }
  | { id: number; kind: "act"; text: string; ok: boolean }
  | { id: number; kind: "confirm"; text: string; state: "asking" | "yes" | "no" }
  | { id: number; kind: "note"; text: string };

type NewLine = Line extends infer L ? (L extends Line ? Omit<L, "id"> : never) : never;

export const MOVE_FORWARD = "Move things forward: look at where we stand, act on the most important next steps, and tell me what changed.";

async function step(messages: AgentMessage[]): Promise<ModelReply> {
  const r = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json", "X-Archymedes": "1" }, body: JSON.stringify({ messages }) });
  const j = (await r.json().catch(() => null)) as (ModelReply & { error?: { message: string } }) | null;
  if (!r.ok || !j || j.error) throw new Error(j?.error?.message ?? `The agent answered ${r.status}.`);
  return j;
}

export interface VaultLink {
  linked: boolean;
  reason?: "off" | "signed_out" | "no_vault";
  signIn?: string;
  vaultId?: string;
  sources?: { source: string; lastSync: string | null; error: string | null }[];
}

/** The person's live vault, through the OS bridge: linked only when signed in with the account that owns it. */
export const vaultPort: NonNullable<AgentPort["vault"]> = {
  async get(path) {
    const r = await fetch(path, { credentials: "same-origin" });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ?? `The vault answered ${r.status}.`);
    return j;
  },
  async post(path, body) {
    const r = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Archymedes": "1" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ?? `The vault answered ${r.status}.`);
    return j;
  },
};

export function useVaultLink(enabled: boolean): VaultLink | null {
  const [v, setV] = useState<VaultLink | null>(null);
  useEffect(() => {
    if (!enabled) return;
    vaultPort.get<VaultLink>("/api/vault").then(setV).catch(() => setV({ linked: false, reason: "off" }));
  }, [enabled]);
  return v;
}

/** Once per browser session: new Stripe revenue flows into the workspace, so revenue goals stay measured. */
export function useRevenueFuel(vault: VaultLink | null, call: AgentPort["call"]) {
  useEffect(() => {
    if (!vault?.linked) return;
    try {
      if (sessionStorage.getItem("archymedes.vault.fueled")) return;
      sessionStorage.setItem("archymedes.vault.fueled", "1");
    } catch {
      /* no session storage: import anyway, duplicates are skipped */
    }
    void importVaultRevenue({ call, vault: vaultPort, nav: { go: () => undefined, openTask: () => undefined, openDecision: () => undefined, think: () => undefined }, now: () => new Date().toISOString() }).catch(() => undefined);
  }, [vault?.linked, call]);
}

/** Whether this deployment has an agent; `onKnown` runs once with the answer (outside render and effect bodies). */
export function useAgentStatus(onKnown?: (enabled: boolean) => void): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  const cb = useRef(onKnown);
  useEffect(() => {
    cb.current = onKnown;
  });
  useEffect(() => {
    const done = (enabled: boolean) => {
      setOn(enabled);
      cb.current?.(enabled);
    };
    fetch("/api/agent/status")
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((j: { enabled?: boolean }) => done(Boolean(j.enabled)))
      .catch(() => done(false));
  }, []);
  return on;
}

export function AgentPanel({ open, onOpenChange, nav, kickoff, onKickoffDone, vault }: {
  open: boolean;
  vault: VaultLink | null;
  onOpenChange(o: boolean): void;
  nav: { go(p: Page): void; openTask(id: string): void; openDecision(id: string): void };
  /** A message to send as soon as the panel opens (the daily review, or "move things forward"). */
  kickoff?: string | null;
  onKickoffDone?(): void;
}) {
  const { call } = useEnt();
  // The workspace's AI data policy decides: "none" means nothing leaves the workspace, so the agent stays off.
  const policy = useGet<{ policy?: string }>(open ? "/ai" : null).data?.policy;
  const blocked = policy === "none";
  const [, setIntake] = usePref("intake-text", "");
  const [speak, setSpeak] = usePref("agent-speak", false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = useRef<AgentMessage[]>([]);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  const nextId = useRef(0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const add = (l: NewLine) => setLines((ls) => [...ls, { ...l, id: nextId.current++ } as Line]);

  useEffect(() => endRef.current?.scrollIntoView({ block: "end" }), [lines]);
  // A confirmation card waiting for a tap: derived from state, never from a ref during render.
  const asking = lines.some((l) => l.kind === "confirm" && l.state === "asking");

  const say = useCallback(
    (text: string) => {
      if (!speak || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = navigator.language || "en-US";
      window.speechSynthesis.speak(u);
    },
    [speak],
  );

  const send = useCallback(
    async (text: string) => {
      const t = text.trim();
      if (!t || busy || blocked) return;
      setBusy(true);
      setError(null);
      add({ kind: "you", text: t });
      const port: AgentPort = {
        call: (method, path, body) => call(method, path, body),
        nav: { go: nav.go, openTask: nav.openTask, openDecision: nav.openDecision, think: (q) => (setIntake(q), nav.go("decisions")) },
        now: () => new Date().toISOString(),
        ...(vault?.linked ? { vault: vaultPort } : {}),
      };
      const onEvent = (e: AgentEvent) => {
        if (e.kind === "text") {
          add({ kind: "agent", text: e.text });
          say(e.text);
        } else if (e.kind === "tool") add({ kind: "act", text: e.summary, ok: e.ok });
        else if (e.kind === "stopped")
          add({ kind: "note", text: e.reason === "error" ? `Stopped: ${e.detail ?? "the agent could not be reached"}` : e.reason === "steps" ? "Paused after many steps. Say “continue” to keep going." : e.reason === "refusal" ? "The model declined that request." : "The reply was cut short." });
      };
      try {
        history.current = await converse(history.current, t, {
          send: step,
          port,
          onEvent,
          confirm: ({ preview }) =>
            new Promise<boolean>((resolve) => {
              add({ kind: "confirm", text: preview, state: "asking" });
              pending.current = (yes) => {
                pending.current = null;
                setLines((ls) => ls.map((l) => (l.kind === "confirm" && l.state === "asking" ? { ...l, state: yes ? "yes" : "no" } : l)));
                resolve(yes);
              };
            }),
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy, blocked, call, nav, say, setIntake, vault?.linked],
  );

  // Kick off (daily review or a button) once the panel is open.
  const kicked = useRef<string | null>(null);
  useEffect(() => {
    if (open && kickoff && kicked.current !== kickoff && !busy && policy !== undefined && !blocked) {
      kicked.current = kickoff;
      onKickoffDone?.();
      void send(kickoff);
    }
  }, [open, kickoff, busy, send, onKickoffDone, policy, blocked]);

  const speech = useSpeech((text) => {
    if (text) void send(text);
  });

  const reset = () => {
    if (busy) return;
    history.current = [];
    setLines([]);
    setError(null);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Archymedes" description="Say what you want done. I act in the OS for you; you confirm anything consequential.">
      <div className="agent">
        {blocked && <p className="agent-note" role="status">This workspace's AI data policy is “Nothing leaves the workspace”, so the agent is off. Change it in Settings → AI to use it.</p>}
        <p className="agent-vault" role="status">
          {vault?.linked ? (
            <>Live vault connected: {(vault.sources ?? []).map((x) => x.source).join(", ") || "no sources yet"}. Revenue, meetings and team decisions fuel goals and decisions.</>
          ) : vault?.reason === "signed_out" ? (
            <>
              Working on this browser's workspace. <a href={vault.signIn ?? "/auth/login?return=/app/"}>Sign in</a> to connect your live vault (Stripe, meetings, team decisions).
            </>
          ) : vault?.reason === "no_vault" ? (
            <>Signed in, but no vault is linked to this account yet.</>
          ) : null}
        </p>
        <div className="agent-log" role="log" aria-live="polite" aria-label="Conversation">
          {!lines.length && (
            <div className="agent-empty">
              <p>Try: “What should I focus on today?”, “Add a task to call Acme Friday for Jordan”, “Mark the pricing page done, it is live”, or “Should we raise prices or add an annual plan?”</p>
              <Button variant="primary" onClick={() => void send(MOVE_FORWARD)} disabled={busy}>
                Move things forward
              </Button>
            </div>
          )}
          {lines.map((l) =>
            l.kind === "you" ? (
              <p key={l.id} className="agent-you">{l.text}</p>
            ) : l.kind === "agent" ? (
              <p key={l.id} className="agent-says">{l.text}</p>
            ) : l.kind === "act" ? (
              <p key={l.id} className={`agent-act ${l.ok ? "" : "agent-act-bad"}`}>
                <span aria-hidden="true">{l.ok ? "✓" : "×"}</span> {l.text}
              </p>
            ) : l.kind === "confirm" ? (
              <div key={l.id} className="agent-confirm" role="group" aria-label="Confirm a step">
                <p>{l.text}</p>
                {l.state === "asking" ? (
                  <div className="agent-confirm-actions">
                    <Button variant="primary" size="sm" onClick={() => pending.current?.(true)}>
                      Do it
                    </Button>
                    <Button size="sm" onClick={() => pending.current?.(false)}>
                      Skip
                    </Button>
                  </div>
                ) : (
                  <p className="agent-confirmed">{l.state === "yes" ? "Confirmed" : "Skipped"}</p>
                )}
              </div>
            ) : (
              <p key={l.id} className="agent-note">{l.text}</p>
            ),
          )}
          {busy && !asking && <p className="agent-note" aria-live="polite">Working…</p>}
          <div ref={endRef} />
        </div>
        <ErrorLine error={error ?? speech.error} />
        <form
          className="agent-input"
          onSubmit={(e) => {
            e.preventDefault();
            const t = draft;
            setDraft("");
            void send(t);
          }}
        >
          <label htmlFor="agent-text" className="sr-only">
            Message Archymedes
          </label>
          <input id="agent-text" value={speech.listening ? speech.interim : draft} onChange={(e) => setDraft(e.target.value)} placeholder={speech.listening ? "Listening…" : "Tell Archymedes what to do"} disabled={busy || blocked} autoComplete="off" />
          {speech.supported && (
            <button type="button" className={`icon-btn ${speech.listening ? "is-on" : ""}`} onClick={() => (speech.listening ? speech.stop() : speech.start())} aria-label={speech.listening ? "Stop listening" : "Speak to Archymedes"} aria-pressed={speech.listening} disabled={busy}>
              <MicIcon />
            </button>
          )}
          <Button type="submit" variant="primary" disabled={busy || !draft.trim()}>
            Send
          </Button>
        </form>
        <div className="agent-foot">
          <label>
            <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read replies aloud
          </label>
          <Button variant="ghost" size="sm" onClick={() => void send(MOVE_FORWARD)} disabled={busy}>
            Move things forward
          </Button>
          <Button variant="ghost" size="sm" onClick={reset} disabled={busy || !lines.length}>
            New conversation
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
