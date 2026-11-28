"use client";

import { useState } from "react";
import { Logo } from "@/components/Logo";
import { Button, Chip, Empty, Field, Progress, Tabs } from "@/components/ui";

const COLORS: [string, string][] = [
  ["bg", "Page"],
  ["surface", "Panels"],
  ["surface-2", "Raised, hover"],
  ["hair", "Dividers"],
  ["hair-2", "Control borders"],
  ["ink", "Text"],
  ["ink-2", "Secondary text"],
  ["ink-3", "Hints, captions"],
  ["accent", "Focus, selection"],
  ["accent-ink", "Links, labels on dark"],
  ["primary", "Primary buttons"],
  ["good", "Done, on track"],
  ["warn", "At risk, waiting"],
  ["bad", "Blocked, off track"],
];

const TYPE: [string, string, string][] = [
  ["Page title", "40 / 1.1 · 400", "Today"],
  ["Section", "24 / 1.25 · 400", "Next in Compass"],
  ["Big number", "64 / 1 · 400", "58%"],
  ["Body", "15 / 1.55 · 400", "Proof of delivery is required to finish a task."],
  ["Label", "12 / 1.4 · 500 · caps", "YOUR PRIME DIRECTIVE"],
  ["Caption", "13 / 1.45 · 400", "Due in 2 days · High impact"],
];

const PAGES: [string, string, string, string][] = [
  ["Today", "What needs me, and are we winning?", "Nothing; it reads everything", "Prime directive, goal status, changes, results"],
  ["Goals", "What are we trying to move, by when?", "Baseline, target, deadline, owner", "Chance of winning, forecast"],
  ["Decisions", "Which option, and who signs?", "Options, forecasts, approval", "Expected value, risk, approved work"],
  ["Compass", "What gets done, by whom?", "Tasks, blockers, proof, context", "Ranked work, board, team load"],
  ["Learning", "Did it work?", "Result reviews, revisit dates", "Track record, lessons"],
  ["Advantages", "What did it leave behind?", "Assets from debriefs", "Compounding advantage"],
  ["Data", "What do the numbers say?", "CSV, Sheets, Stripe, documents", "Measured metrics, freshness"],
  ["Settings", "Who, how, where is it kept?", "People, rules, shared context, backup", "Audit trail, display"],
];

const ROLES: [string, string, string][] = [
  ["Executive", "Goal status and results vs forecast", "Approve decisions; read everything"],
  ["Lead", "Their team's ranked work and blockers", "Frame decisions, assign, rebalance"],
  ["Operator", "Their next task and its done-when", "Update, block, finish with proof, add context"],
  ["Finance", "Spend, results, track record", "Approve and review results independently"],
  ["Auditor", "The trail: who did what, when", "Read only, never change"],
  ["Admin", "Setup gaps and data freshness", "People, rules, data, shared context"],
];

const WRITING = [
  "Buttons say what happens: Add task, Mark done, Approve. Never OK or Submit.",
  "Sentence case. Numbers carry units and dates (2 days, $12k, 27 Nov).",
  "Errors say what to fix: “Add proof of delivery to finish.”",
  "Plain words first; product names (Orion, Compass) only beside them.",
  "One line per hint. Detail goes behind “How this works”.",
];

function Spec({ name, use, children }: { name: string; use: string; children: React.ReactNode }) {
  return (
    <article className="ds-spec">
      <div className="ds-spec-live">{children}</div>
      <h3>{name}</h3>
      <p>{use}</p>
    </article>
  );
}

export default function DesignSystem() {
  const [tab, setTab] = useState("open");
  return (
    <div className="ds">
      <header className="ds-top">
        <a href="/app/" className="top-brand" aria-label="Open the app">
          <Logo />
        </a>
        <nav aria-label="Sections" className="ds-nav">
          {[
            ["principles", "Principles"],
            ["tokens", "Tokens"],
            ["components", "Components"],
            ["content", "Content map"],
            ["people", "Expectations"],
            ["writing", "Writing"],
          ].map(([id, l]) => (
            <a key={id} href={`#${id}`}>
              {l}
            </a>
          ))}
        </nav>
      </header>
      <main id="main" className="ds-main">
        <h1>Design system</h1>
        <p className="ds-lede">How Archymedes OS looks, where things go, and what each person expects to find.</p>

        <section id="principles" aria-labelledby="h-p">
          <h2 id="h-p">Principles</h2>
          <ol className="ds-principles">
            <li>
              <b>One next action.</b> Every screen leads with what to do now.
            </li>
            <li>
              <b>State in form, not color alone.</b> Chips carry a glyph and a word.
            </li>
            <li>
              <b>Evidence over opinion.</b> Done needs proof; results meet forecasts.
            </li>
            <li>
              <b>Input is one click away.</b> The Input dock and ⌘K reach every entry point.
            </li>
            <li>
              <b>Detail on demand.</b> Formulas and storage sit behind disclosures.
            </li>
          </ol>
        </section>

        <section id="tokens" aria-labelledby="h-t">
          <h2 id="h-t">Tokens</h2>
          <ul className="ds-swatches">
            {COLORS.map(([t, use]) => (
              <li key={t}>
                <span className="ds-sw" style={{ background: `var(--${t})` }} />
                <code>--{t}</code>
                <span>{use}</span>
              </li>
            ))}
          </ul>
          <table className="ds-table">
            <caption className="sr-only">Type scale</caption>
            <thead>
              <tr>
                <th scope="col">Style</th>
                <th scope="col">Size / line · weight</th>
                <th scope="col">Sample</th>
              </tr>
            </thead>
            <tbody>
              {TYPE.map(([n, m, s]) => (
                <tr key={n}>
                  <td>{n}</td>
                  <td className="ds-mono">{m}</td>
                  <td>{s}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">Inter for everything. Radius 6px on controls, 8–10px on panels. Spacing steps 4 · 8 · 12 · 16 · 24 · 40.</p>
        </section>

        <section id="components" aria-labelledby="h-c">
          <h2 id="h-c">Components</h2>
          <div className="ds-grid">
            <Spec name="Button" use="Primary once per view; secondary and ghost for the rest.">
              <div className="actions">
                <Button variant="primary">Add task</Button>
                <Button>Read now</Button>
                <Button variant="ghost">Not now</Button>
                <Button disabled>Mark done</Button>
              </div>
            </Spec>
            <Spec name="Status chip" use="Glyph plus word; never color alone.">
              <div className="actions">
                <Chip tone="good">On track</Chip>
                <Chip tone="warn">At risk</Chip>
                <Chip tone="bad">Blocked</Chip>
                <Chip tone="accent">Doing</Chip>
                <Chip>To do</Chip>
              </div>
            </Spec>
            <Spec name="Input slot" use="Dashed and lit when empty: this is where you type.">
              <Field label="Task" htmlFor="ds-in">
                <input id="ds-in" className="input" placeholder="Start with a verb: Call…, Ship…, Fix…" />
              </Field>
            </Spec>
            <Spec name="Filter tabs" use="Filter one list; counts in each tab.">
              <Tabs label="Filter tasks" value={tab} onValueChange={setTab} items={[{ value: "open", label: "Open", count: 5 }, { value: "mine", label: "Mine", count: 2 }, { value: "done", label: "Done", count: 3 }]} />
            </Spec>
            <Spec name="Prime directive" use="One per person, top of Today.">
              <section className="prime ds-mini" aria-label="Example prime directive">
                <span className="prime-label">Your prime directive</span>
                <p className="prime-title">Call the ten largest renewals</p>
                <p className="prime-why">Goal at risk · due Fri</p>
              </section>
            </Spec>
            <Spec name="Recommendation" use="What the system proposes, with Accept and Not now.">
              <div className="rec">
                <span className="rec-kind rec-pilot">Pilot</span>
                <span className="rec-main">
                  <b>Pilot: Faster trial follow-up</b>
                  <span className="rec-why">Goal has a 42% chance; open work covers too little.</span>
                </span>
              </div>
            </Spec>
            <Spec name="Row" use="A list item that opens something.">
              <ul className="rows">
                <li>
                  <span className="row row-static">
                    <span className="row-key">CMP-0004</span>
                    <span className="row-main">
                      <b>Clean up duplicate customer records</b>
                      <span className="muted">Casey Kim · Due in 4 days</span>
                    </span>
                    <Chip tone="bad">Blocked</Chip>
                  </span>
                </li>
              </ul>
            </Spec>
            <Spec name="Board card" use="Drag between columns; click to open.">
              <div className="card ds-card">
                <span className="card-btn">
                  <span className="card-key">CMP-0005</span>
                  <b className="card-t">Draft the next quarter&apos;s options</b>
                  <span className="card-meta">Jordan Reyes · 2 Dec</span>
                </span>
              </div>
            </Spec>
            <Spec name="Progress" use="Share of a known whole.">
              <Progress value={0.57} label="Example progress" />
            </Spec>
            <Spec name="Quest step" use="First-cycle step with its reward; the next one glows.">
              <ol className="checklist">
                <li className="is-next">
                  <span className="check-n" aria-hidden>
                    04
                  </span>
                  <span className="check-t">
                    <b>
                      Approve a decision <span className="quest-xp">+30 XP</span>
                    </b>
                    <span>Someone other than the proposer signs off.</span>
                  </span>
                </li>
              </ol>
            </Spec>
            <Spec name="Context note" use="Encrypted text with what the engine read from it.">
              <div className="ctx-note">
                <p className="ctx-text">Waiting on legal review of the $12k renewal; deadline Dec 3.</p>
                <span className="ctx-chips">
                  <span className="sig sig-blocker">blocker</span>
                  <span className="fact">$12k</span>
                  <span className="fact">dec 3 → 2026-12-03</span>
                </span>
              </div>
            </Spec>
            <Spec name="Disclosure" use="Formulas, storage, ids: there when asked.">
              <details className="tech">
                <summary>How this is calculated</summary>
                <p>Compass: risk-adjusted cost of delay ÷ effort, over Orion&apos;s beliefs.</p>
              </details>
            </Spec>
            <Spec name="Empty state" use="Say what will appear and how to add the first.">
              <Empty>No results yet. When approved work is delivered, its result is measured here.</Empty>
            </Spec>
            <Spec name="Activity line" use="Since you last looked: who, what, when.">
              <ul className="feed">
                <li className="feed-good">
                  <span className="feed-dot" aria-hidden />
                  <span className="feed-t">
                    <b>Casey Kim</b> finished CMP-0007 with proof
                  </span>
                  <span className="feed-at">2 h ago</span>
                </li>
              </ul>
            </Spec>
          </div>
        </section>

        <section id="content" aria-labelledby="h-ca">
          <h2 id="h-ca">Content map</h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col">Answers</th>
                  <th scope="col">You put in</th>
                  <th scope="col">You get</th>
                </tr>
              </thead>
              <tbody>
                {PAGES.map(([p, q, i, o]) => (
                  <tr key={p}>
                    <th scope="row">{p}</th>
                    <td>{q}</td>
                    <td>{i}</td>
                    <td>{o}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">Order inside a page: the answer first (status, number), then the next action, then the list, then detail behind disclosures.</p>
        </section>

        <section id="people" aria-labelledby="h-r">
          <h2 id="h-r">What each person expects</h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">Role</th>
                  <th scope="col">Sees first</th>
                  <th scope="col">Can do</th>
                </tr>
              </thead>
              <tbody>
                {ROLES.map(([r, s, d]) => (
                  <tr key={r}>
                    <th scope="row">{r}</th>
                    <td>{s}</td>
                    <td>{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="writing" aria-labelledby="h-w">
          <h2 id="h-w">Writing</h2>
          <ul className="ds-principles">
            {WRITING.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
