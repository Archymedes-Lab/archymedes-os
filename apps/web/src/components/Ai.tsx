"use client";

import { tr } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { useAction, useEnt, useGet } from "@/lib/client";
import { Button, ErrorLine, Field, Section, Select } from "./ui";

export interface AiStatus {
  connected: boolean;
  model: string | null;
  keyHint: string | null;
  policy: "none" | "aggregates_only" | "redacted_records";
  canConfigure: boolean;
  available: boolean;
  usageToday: { calls: number; promptTokens: number; completionTokens: number };
  dailyCap: number;
}

export interface AiSuggestion {
  model: string;
  summary: string;
  goalName: string | null;
  goalId: string | null;
  options: { name: string; why: string }[];
  factors: { name: string; why: string }[];
  risks: string[];
  questions: { text: string; why: string }[];
}

const POLICY: Record<AiStatus["policy"], { label: string; sent: string }> = {
  none: { label: "Nothing leaves the workspace", sent: "No model is ever called: decision help and Talk to Archymedes are both off." },
  aggregates_only: { label: "Goal and metric names only", sent: "Decision help: what you type, goal and metric names, and the engine's own reading. Never notes, people, tasks or figures. Talking to Archymedes is separate: it reads what it needs to act for you (goals, tasks, decisions, notes you mention), routed only to model providers that keep no data. Choose “Nothing leaves the workspace” to switch it off." },
  redacted_records: { label: "Also task and decision titles", sent: "Decision help: as above, plus open task titles and past decision titles. Never notes, people or figures. Talking to Archymedes reads what it needs to act for you, routed only to providers that keep no data." },
};

/** Pick a sensible default from OpenRouter's public list: a fast Claude model if offered. */
function preferred(ids: string[]): string {
  return ids.find((m) => /^anthropic\/claude.*haiku/i.test(m)) ?? ids.find((m) => /^anthropic\/claude.*sonnet/i.test(m)) ?? ids[0] ?? "";
}

function useModels(enabled: boolean): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    // The public model list: no key, nothing about this workspace is sent.
    fetch("https://openrouter.ai/api/v1/models")
      .then((r) => r.json())
      .then((j: { data?: { id: string }[] }) => live && setIds((j.data ?? []).map((m) => m.id).filter((id) => /^[a-z0-9][a-z0-9._-]*\//.test(id))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);
  return ids;
}

export function AiSettings() {
  const { call } = useEnt();
  const { data } = useGet<AiStatus>("/ai");
  const { busy, error, run } = useAction();
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const ids = useModels(!!data?.canConfigure);
  const chosen = model || data?.model || preferred(ids);
  if (!data) return null;
  return (
    <Section title={tr("settings.ai")} aside={<span className="muted">OpenRouter</span>}>
      <p className="note">Lets Orion use a model to sharpen how a decision is framed: better options, factors, risks and questions. The engine still does every calculation; nothing a model says becomes a number.</p>
      {data.canConfigure && (
        <Field label="What may be sent" hint={POLICY[data.policy].sent}>
          <Select label="What may be sent" value={data.policy} onValueChange={(v) => run(() => call("POST", "/profile", { aiDataPolicy: v }))} options={(Object.keys(POLICY) as AiStatus["policy"][]).map((p) => ({ value: p, label: POLICY[p].label }))} />
        </Field>
      )}
      {data.connected ? (
        <dl className="facts">
          <div>
            <dt>Model</dt>
            <dd>{data.model}</dd>
          </div>
          <div>
            <dt>Key</dt>
            <dd>sk-or-…{data.keyHint}</dd>
          </div>
          <div>
            <dt>Today</dt>
            <dd>
              {data.usageToday.calls} of {data.dailyCap} calls · {(data.usageToday.promptTokens + data.usageToday.completionTokens).toLocaleString()} tokens
            </dd>
          </div>
        </dl>
      ) : null}
      {data.canConfigure && (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => call("POST", "/ai", { model: chosen, ...(key.trim() ? { key: key.trim() } : {}) }))) setKey("");
          }}
        >
          <div className="grid-2">
            <Field label="Model" hint={ids.length ? `${ids.length} available` : "Loading the list…"}>
              <Select label="Model" value={chosen} onValueChange={setModel} options={(ids.length ? ids : chosen ? [chosen] : []).map((id) => ({ value: id, label: id }))} />
            </Field>
            <Field label={data.connected ? "New key (optional)" : "OpenRouter key"} htmlFor="ai-key" hint="Checked with OpenRouter, then encrypted. Never shown again.">
              <input id="ai-key" className="input" type="password" autoComplete="off" spellCheck={false} placeholder="sk-or-…" value={key} onChange={(e) => setKey(e.target.value)} />
            </Field>
          </div>
          <div className="actions">
            <Button type="submit" variant="primary" disabled={busy || !chosen || (!data.connected && !key.trim())}>
              {data.connected ? "Save" : "Connect"}
            </Button>
            {data.connected && (
              <Button variant="ghost" disabled={busy} onClick={() => run(() => call("POST", "/ai/disconnect", {}))}>
                Disconnect
              </Button>
            )}
          </div>
        </form>
      )}
      {!data.canConfigure && !data.connected && <p className="note">Not connected. An admin can connect a model here.</p>}
      <ErrorLine error={error} />
      <details className="tech">
        <summary>How keys and calls are handled</summary>
        <p>The key is checked with OpenRouter, then sealed with AES-256-GCM under this workspace&apos;s key; only its last four characters stay readable. In this browser edition, calls go straight from your browser to OpenRouter; in team workspaces, from the server. Each call is counted, capped at {data.dailyCap} a day, and recorded in the audit trail as &ldquo;a model was asked&rdquo;, never with what was said. Answers are checked against a strict shape and anything else is dropped.</p>
      </details>
    </Section>
  );
}
