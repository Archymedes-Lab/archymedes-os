"use client";

import { useEffect, useState } from "react";
import type { Objective } from "@archymedes/engine/api-types";
import type { Understanding } from "@archymedes/engine/intake";
import { goalStatus, pct, STATE_LABEL, useGet } from "@/lib/client";
import { usePref } from "@/lib/prefs";
import { useSpeech } from "@/lib/speech";
import { MicIcon } from "./CommandBar";
import type { Nav } from "./Shell";
import { Button, Chip, ErrorLine, Select } from "./ui";
import type { AiStatus, AiSuggestion } from "./Ai";
import { useAction, useEnt } from "@/lib/client";

const KIND = { yes_no: "Yes or no", choice: "A choice between options", open: "An open problem" } as const;
const STAKES = { high: "bad", medium: "warn", low: "good" } as const;
const REVERSE = { hard: "Hard to undo", easy: "Easy to reverse", unknown: "Reversibility unknown" } as const;

/** Orion intake: say what you are deciding, however vaguely; see what it means and what it touches, live. */
export function Intake({ nav, onDraft, canDraft }: { nav: Nav; onDraft(d: Understanding["draft"]): void; canDraft: boolean }) {
  // Kept as a per-viewer preference: ⌘K can hand a sentence over, and a half-written decision survives a reload.
  const [text, setText] = usePref("intake-text", "");
  const [q, setQ] = useState(text);
  const [goalId, setGoalId] = useState("");
  const [amount, setAmount] = useState("");
  const [by, setBy] = useState("");
  const [extra, setExtra] = useState("");
  const goals = useGet<{ objectives: Objective[] }>("/objectives");
  const { call } = useEnt();
  const ai = useGet<AiStatus>("/ai").data;
  const [refined, setRefined] = useState<{ for: string; s: AiSuggestion } | null>(null);
  const refine = useAction();
  const canRefine = !!ai?.connected && ai.policy !== "none" && canDraft;
  const addOption = (name: string) => setExtra((x) => (x.split(/\n|;/).map((y) => y.trim()).includes(name) ? x : x ? `${x}; ${name}` : name));
  const speech = useSpeech((said) => {
    setText((t) => (t ? `${t} ${said}` : said));
  });
  useEffect(() => {
    const id = setTimeout(() => setQ(text), 280);
    return () => clearTimeout(id);
  }, [text]);
  const params = new URLSearchParams({ text: q });
  if (goalId) params.set("goal", goalId);
  if (amount.trim()) params.set("amount", amount.trim());
  if (by) params.set("by", by);
  for (const o of extra.split(/\n|;/).map((x) => x.trim()).filter(Boolean)) params.append("option", o);
  const { data: u } = useGet<Understanding>(q.trim().length >= 6 ? `/understand?${params}` : null);
  const show = u && q.trim().length >= 6;
  return (
    <section className="intake" aria-labelledby="intake-h">
      <h2 id="intake-h" className="intake-h">
        What are you deciding?
      </h2>
      <div className="intake-bar">
        <textarea
          className="input intake-input"
          rows={2}
          aria-label="Describe the decision"
          placeholder={speech.listening ? "Listening…" : "Say it however it comes: “not sure if we should raise prices on annual plans this quarter”"}
          value={speech.listening && speech.interim ? `${text} ${speech.interim}`.trim() : text}
          onChange={(e) => setText(e.target.value)}
        />
        {speech.supported && (
          <button type="button" className={`icon-btn cmdk-mic ${speech.listening ? "is-on" : ""}`} aria-pressed={speech.listening} aria-label={speech.listening ? "Stop listening" : "Speak the decision"} onClick={() => (speech.listening ? speech.stop() : speech.start())}>
            <MicIcon />
          </button>
        )}
      </div>
      {show && (
        <div className="reading" aria-live="polite">
          <div className="reading-head">
            <span className="reading-label">Orion reads this as</span>
            <span className="clarity" title="How much of a decision could be read">
              <span className="clarity-bar" aria-hidden>
                <span style={{ width: `${Math.round(u.clarity * 100)}%` }} />
              </span>
              {Math.round(u.clarity * 100)}% clear
            </span>
          </div>
          <p className="reading-title">{u.title}</p>
          <div className="reading-chips">
            <Chip tone="accent">{KIND[u.kind]}</Chip>
            <Chip tone={STAKES[u.stakes.level]}>{u.stakes.level === "high" ? "High stakes" : u.stakes.level === "medium" ? "Medium stakes" : "Low stakes"}</Chip>
            <Chip tone={u.reversibility === "hard" ? "warn" : u.reversibility === "easy" ? "good" : "neutral"}>{REVERSE[u.reversibility]}</Chip>
            {u.signals.filter((s) => s !== "deadline").map((s) => (
              <span key={s} className="reason">
                {s}
              </span>
            ))}
          </div>
          {u.stakes.reasons.length > 0 && <p className="reading-why">{u.stakes.reasons.join(" · ")}</p>}

          <div className="reading-grid">
            <div className="reading-cell">
              <span className="rc-k">Goal it moves</span>
              {u.goal ? (
                <>
                  <b>{u.goal.name}</b>
                  <span className="rc-s">
                    <Chip tone={goalStatus(u.goal.pWin).tone}>{goalStatus(u.goal.pWin).label}</Chip> {u.goal.pWin != null && `${pct(u.goal.pWin)} chance`}
                    {u.goal.matched === "only goal" ? " · assumed" : ""}
                  </span>
                </>
              ) : (
                <span className="rc-missing">Not clear yet</span>
              )}
            </div>
            <div className="reading-cell">
              <span className="rc-k">Money</span>
              {u.money ? (
                <>
                  <b>{u.money.text}</b>
                  <span className="rc-s">{u.money.role}</span>
                </>
              ) : (
                <span className="rc-missing">Not said</span>
              )}
            </div>
            <div className="reading-cell">
              <span className="rc-k">Show results by</span>
              {u.horizon ? (
                <>
                  <b>{u.horizon.text}</b>
                  <span className="rc-s">{u.horizon.days} days</span>
                </>
              ) : (
                <span className="rc-missing">Not said</span>
              )}
            </div>
            <div className="reading-cell">
              <span className="rc-k">Options</span>
              {u.options.length ? (
                <ul className="rc-opts">
                  {u.options.map((o) => (
                    <li key={o.name}>
                      {o.name}
                      {o.source === "playbook" && <small> · from your playbook</small>}
                    </li>
                  ))}
                  <li className="muted">Doing nothing (always compared)</li>
                </ul>
              ) : (
                <span className="rc-missing">None named</span>
              )}
            </div>
          </div>

          {(u.connected.lessons.length > 0 || u.connected.decisions.length > 0 || u.connected.tasks.length > 0 || u.connected.priorities.length > 0 || u.connected.sharedDecisions.length > 0) && (
            <div className="connected">
              <span className="rc-k">Connected</span>
              <ul>
                {u.connected.lessons.map((l) => (
                  <li key={`l${l.decisionId}`} className="cx cx-lesson">
                    <span className="cx-tag">Lesson</span>
                    <button type="button" className="link" onClick={() => nav.openDecision(l.decisionId)}>
                      {l.title}
                    </button>
                    <span className="cx-t">{l.text}</span>
                  </li>
                ))}
                {u.connected.decisions
                  .filter((d) => !u.connected.lessons.some((l) => l.decisionId === d.id))
                  .map((d) => (
                    <li key={`d${d.id}`} className="cx">
                      <span className="cx-tag">Decision</span>
                      <button type="button" className="link" onClick={() => nav.openDecision(d.id)}>
                        {d.title}
                      </button>
                      <span className="cx-t">{STATE_LABEL[d.state] ?? d.state}</span>
                    </li>
                  ))}
                {u.connected.tasks.map((t) => (
                  <li key={`t${t.id}`} className="cx">
                    <span className="cx-tag">Task</span>
                    <button type="button" className="link" onClick={() => nav.openTask(t.id)}>
                      {t.key} {t.title}
                    </button>
                  </li>
                ))}
                {u.connected.priorities.map((p) => (
                  <li key={`p${p.title}`} className="cx">
                    <span className="cx-tag">Shared priority #{p.rank}</span>
                    <span className="cx-t">{p.title}</span>
                  </li>
                ))}
                {u.connected.sharedDecisions.map((d) => (
                  <li key={`s${d}`} className="cx">
                    <span className="cx-tag">Agreed</span>
                    <span className="cx-t">{d}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {u.questions.length > 0 && (
            <div className="intake-qs">
              <span className="rc-k">
                {u.questions.length === 1 ? "One question" : `${u.questions.length} questions`} to sharpen it
              </span>
              {u.questions.map((qq) => (
                <div key={qq.key} className="iq">
                  <span className="iq-t">
                    <b>{qq.text}</b>
                    <small>{qq.why}</small>
                  </span>
                  {qq.key === "goal" && <Select label={qq.text} value={goalId} onValueChange={setGoalId} options={(goals.data?.objectives ?? []).map((o) => ({ value: o.id, label: o.name }))} placeholder="Pick a goal" />}
                  {qq.key === "amount" && <input className="input" aria-label={qq.text} inputMode="decimal" placeholder="e.g. 5000" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />}
                  {qq.key === "by" && <input className="input" aria-label={qq.text} type="date" value={by} onChange={(e) => setBy(e.target.value)} />}
                  {qq.key === "options" && <input className="input" aria-label={qq.text} placeholder="Options, separated by ;" value={extra} onChange={(e) => setExtra(e.target.value)} />}
                  {qq.key === "reversibility" && <span className="muted">If not, start with a pilot as one of the options.</span>}
                </div>
              ))}
            </div>
          )}

          {refined && refined.for === q && (
            <div className="ai-view">
              <span className="rc-k">
                Suggested by {refined.s.model} · suggestions only, Orion computes
              </span>
              {refined.s.summary && <p className="ai-sum">{refined.s.summary}</p>}
              {refined.s.goalId && refined.s.goalId !== u.goal?.id && (
                <p className="cx">
                  <span className="cx-tag">Goal</span> {refined.s.goalName}{" "}
                  <button type="button" className="link" onClick={() => setGoalId(refined.s.goalId!)}>
                    Use this goal
                  </button>
                </p>
              )}
              {refined.s.options.length > 0 && (
                <ul className="ai-list" aria-label="Suggested options">
                  {refined.s.options.map((o) => (
                    <li key={o.name}>
                      <b>{o.name}</b> <span className="cx-t">{o.why}</span>{" "}
                      <button type="button" className="link" onClick={() => addOption(o.name)} aria-label={`Add option: ${o.name}`}>
                        Add
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {refined.s.factors.length > 0 && (
                <p className="cx">
                  <span className="cx-tag">Depends on</span> {refined.s.factors.map((f) => f.name).join(" · ")}
                </p>
              )}
              {refined.s.risks.length > 0 && (
                <p className="cx">
                  <span className="cx-tag">Risks</span> {refined.s.risks.join(" · ")}
                </p>
              )}
              {refined.s.questions.length > 0 && (
                <ul className="ai-list">
                  {refined.s.questions.map((qq) => (
                    <li key={qq.text}>
                      <b>{qq.text}</b> <span className="cx-t">{qq.why}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <ErrorLine error={refine.error} />
          <div className="actions">
            {canRefine && (
              <Button disabled={refine.busy} onClick={() => refine.run(async () => setRefined({ for: q, s: (await call<{ ai: AiSuggestion }>("POST", "/ai/understand", { text: q })).ai }))}>
                {refine.busy ? "Asking the model…" : refined?.for === q ? "Ask again" : "Refine with AI"}
              </Button>
            )}
            {canDraft && (
              <Button variant="primary" disabled={!u.options.length} onClick={() => onDraft(u.draft)}>
                Draft this decision
              </Button>
            )}
            <span className="muted">{u.options.length ? "Opens the comparison with this filled in. Figures you don't know stay blank." : "Name at least one option to draft it."}</span>
          </div>
          <details className="tech">
            <summary>How this was read</summary>
            <p>Read by the Archymedes engine in your browser, the way Orion does: no AI service sees it and nothing is billed. The type of decision comes from its wording; the goal from goal names and what each metric measures; money, dates and people from the text; reversibility from words like hire, contract, pilot or test; the connections from your own tasks, decisions, reviewed results and shared context. It never invents figures: anything it cannot read becomes a question.</p>
          </details>
        </div>
      )}
    </section>
  );
}
