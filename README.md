# Archymedes OS

**Winning = Good decisions × Effective execution × Continuous learning.**

Archymedes OS helps any company make measurable progress on its goals:

1. **Good decisions — Orion.** Compare options, always including doing nothing, against one measurable goal, and record the forecast before acting. Orion recommends π* = argmax P(Win | π, E): the option most likely to meet the goal.
2. **Effective execution — Compass.** Every piece of work has an owner, done-when criteria, visible blockers and proof of delivery. Tasks are ranked by impact, confidence, lasting advantage, effort and urgency, with the reasons shown.
3. **Continuous learning.** Compare what happened with the forecast, keep the lesson, and record what the cycle left behind.

**Aftermath** closes the loop. Every measured result is diagnosed against its forecast: how much of it was realized, which scenario it landed in, and whether the gap could be noise. Verified results build the workspace's **track record**, and Orion shows each new forecast adjusted by it (shrunk toward no adjustment while history is thin, weighting randomized evidence above before-and-after). Lessons from earlier decisions on the same goal appear while you decide. A review sets a revisit date that shows on Today, and **Start follow-up decision** carries the options and the lesson into the next cycle, linked both ways. Any decision downloads as a one-page Markdown memo, and Settings backs up and restores the whole browser workspace.

Each goal shows **P(Win | X)**, its chance of being met by the deadline. The workspace shows its **loop strength**, P(D) · P(A | D) · P(L | D, A), measured from its own history. The weakest link is flagged, because it limits the whole loop. **Advantage compounds**: each cycle can leave behind something valuable and hard to copy (customer trust, deeper integrations, better decision data), and the app tracks it.

Live at **https://os.archymedes.xyz**. No account is needed; the workspace runs and is saved in your browser.

## Repository

| Path | What |
| --- | --- |
| `packages/engine` | Pure TypeScript engine: Orion reference evaluator, the winning model, Compass, outcome measurement, calibration, templates, CSV import, the Enterprise API. No Node or browser dependencies. |
| `apps/web` | Next.js app (static export), Radix UI and hand-built SVG charts. Runs the engine in the browser. |
| `apps/api` | Cloudflare Worker: serves the app and the hosted API. Durable Object per workspace, R2 for documents, AuthKit sign-in, encrypted connector keys. Hosted accounts are built and tested but switched off (`NEXT_PUBLIC_HOSTED`). |

## Develop

```bash
bun install
bun run test          # engine, api and web unit tests
cd apps/web && bun run e2e   # Playwright journeys with axe accessibility checks
bun run build         # static web build into apps/web/out
bun run deploy        # build, then wrangler deploy (apps/api)
```

The engine's maths is pinned by property-based tests (`packages/engine/test/invariants.test.ts`) and by the worked example used as its calculator fixture (`evaluator.test.ts`).

## What is open, what is not, and the licences

Archymedes OS is **source-available**, not open source. Read [LICENSING.md](LICENSING.md) for the exact terms.

| Part | Where | Licence |
| --- | --- | --- |
| The OS app (engine, web, API worker), the agent's tools and loop, the Orion and Compass clients | this repository | [PolyForm Noncommercial 1.0.0](LICENSE): free for noncommercial use; commercial use needs permission ([COMMERCIAL.md](COMMERCIAL.md)) |
| The Context Vault's trust and integration layer: encryption, event-log format, backups and their verifier, MCP protocol and grants, connector SDK (`packages/vault`) | this repository | [Apache-2.0](packages/vault/LICENSE), so anyone can audit how data is protected and build on the format |
| Orion's decision engine (`packages/orion`, vendored) | this repository | [Apache-2.0](packages/orion/LICENSE), as upstream |
| The hosted intelligence: the outcome ledger's scoring, company workspaces and sharing, pooled base rates, the agent's production prompt, the hosted vault service | Archymedes' hosted service only | proprietary; not in the public edition |

The public edition runs on its own: the app works in the browser, and the vault package's encryption, log, backups and MCP access rules are complete and tested. The hosted service at vault.archymedes.xyz adds the compounding parts above.
