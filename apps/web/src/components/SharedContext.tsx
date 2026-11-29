"use client";

import { tr } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import type { SharedContextView } from "@archymedes/engine/api-types";
import { ago, date, useAction, useEnt, useGet } from "@/lib/client";
import { Button, ErrorLine, Field, Section } from "./ui";

/** Settings: link the workspace to a ctx-engine project with a read-only key. */
export function SharedContextSettings() {
  const { call } = useEnt();
  const { data } = useGet<SharedContextView>("/shared-context");
  const { busy, error, run } = useAction();
  const [project, setProject] = useState("");
  const [key, setKey] = useState("");
  if (!data) return null;
  return (
    <Section title={tr("settings.shared")} aside={<span className="muted">ctx engine</span>}>
      <p className="note">The goal, priorities, approved decisions and owners every Archymedes tool shares. Archymedes OS reads them with a read-only key, shows them on Today and recommends work for priorities nobody is on.</p>
      {data.connected ? (
        <>
          <dl className="facts">
            <div>
              <dt>Project</dt>
              <dd>{data.context?.name ?? data.project}</dd>
            </div>
            <div>
              <dt>Key</dt>
              <dd>ctxk_…{data.keyHint}</dd>
            </div>
            <div>
              <dt>Last read</dt>
              <dd>{data.syncedAt ? `${date(data.syncedAt)} · revision ${data.revision ?? "?"}` : "never"}</dd>
            </div>
          </dl>
          {data.lastError && <p className="error">{data.lastError}</p>}
          <div className="actions">
            <Button disabled={busy} onClick={() => run(() => call("POST", "/shared-context/sync", {}))}>
              Read now
            </Button>
            {data.canConnect && (
              <Button variant="ghost" disabled={busy} onClick={() => run(() => call("POST", "/shared-context/disconnect", {}))}>
                Disconnect
              </Button>
            )}
          </div>
        </>
      ) : data.canConnect ? (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => call("POST", "/shared-context", { project: project.trim(), key: key.trim() }))) setKey("");
          }}
        >
          <div className="grid-2">
            <Field label="Project" htmlFor="ctx-project" hint="The slug in ctx, e.g. archymedes-os.">
              <input id="ctx-project" className="input" value={project} onChange={(e) => setProject(e.target.value)} placeholder="archymedes-os" autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="Read-only key" htmlFor="ctx-key" hint="ctx key create os:<you>, then ctx grant <project> os:<you> viewer.">
              <input id="ctx-key" className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="ctxk_…" autoComplete="off" spellCheck={false} />
            </Field>
          </div>
          <Button type="submit" variant="primary" disabled={busy || !project.trim() || !key.trim()}>
            Connect
          </Button>
        </form>
      ) : (
        <p className="note">Not connected. An admin can link a ctx project here.</p>
      )}
      <ErrorLine error={error} />
      <details className="tech">
        <summary>How the key and context are kept</summary>
        <p>The key is checked against the project before it is saved, then sealed with AES-256-GCM under this workspace's own key, like task context; it is never shown again or sent anywhere except ctx-engine. Each snapshot of the shared context is sealed the same way. The audit trail records only which revision and head hash were read, so two tools can prove they saw the same version. Access is read-only: nothing here can change the shared context.</p>
        {data.connected && (
          <dl>
            <dt>Encryption</dt>
            <dd>{data.storage.alg === "A256GCM" ? "AES-256-GCM, per-workspace key (HKDF-SHA-256)" : data.storage.alg}</dd>
            <dt>Head hash</dt>
            <dd>{data.headHash ?? "—"}</dd>
          </dl>
        )}
      </details>
    </Section>
  );
}

const STALE_MS = 10 * 60_000;

/** Today: the shared goal, priorities and approved decisions, read fresh when stale. */
export function useSharedContext() {
  const { call } = useEnt();
  const q = useGet<SharedContextView>("/shared-context");
  const tried = useRef<string | null>(null);
  const d = q.data;
  const project = d?.connected ? d.project : null;
  const syncedAt = d?.connected ? d.syncedAt : null;
  useEffect(() => {
    // Refresh once per view when the snapshot is old; failures stay visible as lastError.
    if (!project || tried.current === project) return;
    if (syncedAt && Date.now() - Date.parse(syncedAt) < STALE_MS) return;
    tried.current = project;
    void call("POST", "/shared-context/sync", {}).catch(() => undefined);
  }, [project, syncedAt, call]);
  return d;
}

export function SharedContextBody({ d }: { d: Extract<SharedContextView, { connected: true }> }) {
  const c = d.context;
  if (!c) return <p className="note">{d.lastError ?? "Not read yet."}</p>;
  const unworked = new Set(d.unworked.map((p) => p.id));
  return (
    <div className="shared">
      {c.goal && <p className="shared-goal">{c.goal.text}</p>}
      {c.priorities.length > 0 && (
        <ol className="shared-pri" aria-label="Shared priorities">
          {c.priorities.slice(0, 5).map((p) => (
            <li key={p.id}>
              <span className="shared-rank">{p.rank}</span>
              <span className="shared-t">{p.title}</span>
              {unworked.has(p.id) && <span className="reason">No task on it</span>}
            </li>
          ))}
        </ol>
      )}
      {c.decisions.length > 0 && (
        <p className="note">
          <b>Approved:</b> {c.decisions.slice(0, 3).map((x) => x.title).join(" · ")}
        </p>
      )}
      {d.lastError && <p className="error">{d.lastError}</p>}
      <details className="tech">
        <summary>Version and sources</summary>
        <dl>
          <dt>Project</dt>
          <dd>{c.project}</dd>
          <dt>Revision</dt>
          <dd>{c.revision ?? "—"}</dd>
          <dt>Head hash</dt>
          <dd>{c.headHash ?? "—"}</dd>
          <dt>Read</dt>
          <dd>{d.syncedAt ? ago(d.syncedAt) : "—"}</dd>
          {c.owners.map((o) => [<dt key={`a${o.area}`}>Owner · {o.area}</dt>, <dd key={`o${o.area}`}>{o.owner}</dd>])}
          {c.sources.map((s) => [
            <dt key={`t${s.id}`}>{s.title}</dt>,
            <dd key={`u${s.id}`}>
              {s.url ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">
                  {s.url}
                </a>
              ) : (
                "—"
              )}
            </dd>,
          ])}
        </dl>
      </details>
    </div>
  );
}
