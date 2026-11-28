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
| `monitor.ts` | Health checks: a broken chain, failing or stale sources |

```bash
bun test test/    # invariants: chain, idempotent ingest, rebuild = incremental, sealing, backups, grants
```

Licence: [Apache-2.0](LICENSE).
