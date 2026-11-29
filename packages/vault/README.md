# @archymedes/vault: the Context Vault's trust and integration layer (Apache-2.0)

The open part of the Archymedes Context Vault: everything a customer, auditor or integrator needs to verify how
data is protected and to build on the format. The hosted service adds proprietary intelligence on top (outcome
ledger scoring, company workspaces, pooled base rates); it is not in this package.

| Module | What it is |
| --- | --- |
| `keyring.ts` | Envelope encryption: a per-vault AES-256-GCM data key, wrapped by a numbered key-encryption key held outside the database; rotation, rewrap, crypto-shredding |
| `events.ts`, `vault.ts`, `sql.ts` | The event-log format: append-only, hash-chained (`hash = sha256(prev ‖ header ‖ nonce ‖ ciphertext)`), every payload sealed with its header as associated data; projections rebuildable from the log; runs on any SQLite (Durable Objects, Bun, Node) |
| `backup.ts` | Sealed backups, a verifier that needs no keys, and restore |
| `entities.ts` | Deterministic entity keys (people, companies, customers), blinded with the vault's own key before storage |
| `mcp.ts` | The MCP server's protocol (2026-07-28 stateless and 2025 `initialize` clients) and access rules: deny by default, per-client grants, provenance on every record, outsider text wrapped as untrusted |
| `connectors/`, `sync.ts` | The connector SDK (`Connector`, `Delta`) and connectors for Stripe, Google Calendar, Google Drive (`drive.file`) and ctx-engine |
| `connectors/slack.ts` | Slack (OAuth v2 bot token, read-only scopes): channel history by per-channel `ts` cursor, thread replies, edits as new versions, Slack Connect and bot authors marked external/untrusted, `verifySlackSignature` for Events API pushes (which only wake a sync) |
| `zoned.ts` | Wall-clock time in IANA zones on Intl only: a local `YYYY-MM-DDTHH:MM` + zone to an instant (DST gaps resolve forward, repeated hours to the first), next local time of day |
| `notify.ts`, `notify-templates.ts` | Reminders as pure functions: what is due (scheduled tasks, meetings, morning digest, timer nudges), quiet hours, no duplicates by stable keys, 2-4 line briefs from the entity graph, email and push message text; every string in a per-language template table formatted with Intl; `sendEmail` for Resend |
| `push.ts` | Web Push with no dependencies: VAPID (RFC 8292, ES256 JWT on WebCrypto), aes128gcm payload encryption (RFC 8291/8188: ECDH P-256 + HKDF + AES-128-GCM), `sendPush` reporting gone subscriptions (404/410) |
| `schedule.ts` | The OS's upcoming schedule as sealed `task` records: validated, idempotent, removals become deletions |
| `monitor.ts` | Health checks: a broken chain, failing or stale sources |

```bash
bun test test/    # invariants: chain, idempotent ingest, rebuild = incremental, sealing, backups, grants
```

Licence: [Apache-2.0](LICENSE).
