import { canonical, sha256hex } from "./bytes";
import type { Change, Grant, RecordBody, RecordKind, Share } from "./events";
import { entityKeys, ftsQuery, sameParty, searchText, type EntityKind } from "./entities";
import { validate } from "./events";
import type { Keyring, Sealed, WrappedDek } from "./keyring";
import { randomKey, rewrapDek, Sealer, unwrapDek, wrapDek } from "./keyring";
import type { Row, Sql } from "./sql";
import { ALL_TABLES, migrate, PROJECTION_TABLES } from "./sql";

/**
 * One person's vault (architecture §2-§5): an append-only, hash-chained, sealed event log with disposable
 * projections, behind the SQL port. One instance is the single writer for its vault; appends are serialized
 * here as well, because WebCrypto is async and two requests could otherwise interleave between reading the
 * chain head and writing the next link.
 */

export interface Header {
  seq: number;
  id: string;
  at: string;
  type: Change["type"];
  source: string;
  account: string;
  externalId: string;
  contentHash: string;
  dekVersion: number;
}

export interface Appended {
  seq: number;
  hash: string;
  duplicate: boolean;
}

export interface AppendMeta {
  /** Connector events pass their source identity, so a replay of the same content is a no-op (invariant 4). */
  source?: string;
  account?: string;
  externalId?: string;
}

export interface LedgerRow {
  forecastId: string;
  due: string;
  status: "open" | "settled";
  compassTask: string | null;
  body: { goal: string; decisionId: string | null; decisionType?: import("./events").DecisionType; binding: Extract<Change, { type: "forecast_bound" }>["binding"]; forecast: Extract<Change, { type: "forecast_bound" }>["forecast"]; outcome?: Omit<Extract<Change, { type: "outcome_measured" }>, "type" | "forecastId"> };
}

const aadOf = (h: Header) => `archymedes-vault-event:${canonical(h)}`;
export const linkHash = (prev: string, h: Header, nonce: string, ct: string) => sha256hex(`${prev}\n${canonical(h)}\n${nonce}\n${ct}`);
export const genesisHash = (vaultId: string) => sha256hex(`archymedes-vault-genesis:${vaultId}`);

export class VaultError extends Error {}

export class Vault {
  private sealers = new Map<number, Promise<Sealer>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sql: Sql,
    private readonly ring: Keyring,
    private readonly now: () => string = () => new Date().toISOString(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {
    migrate(sql);
  }

  get id(): string | null {
    return (this.sql.all("SELECT v FROM meta WHERE k = 'vault_id'")[0]?.v as string | undefined) ?? null;
  }

  private mustId(): string {
    const id = this.id;
    if (!id) throw new VaultError("This vault does not exist yet.");
    return id;
  }

  async create(vaultId: string, owner: string): Promise<Appended> {
    if (this.id) throw new VaultError("Vault already exists.");
    const dek = randomKey();
    const w = await wrapDek(this.ring, vaultId, 1, dek);
    this.sql.tx(() => {
      this.sql.all("INSERT INTO meta (k, v) VALUES ('vault_id', ?)", vaultId);
      this.sql.all("INSERT INTO keys (version, kek_id, wrapped, created_at) VALUES (?, ?, ?, ?)", w.version, w.kekId, w.wrapped, this.now());
    });
    return this.append({ type: "vault_created", vaultId, owner });
  }

  // ---- keys ----

  private currentVersion(): number {
    const v = this.sql.all("SELECT MAX(version) AS v FROM keys")[0]?.v;
    if (typeof v !== "number") throw new VaultError("This vault has no data key (erased?).");
    return v;
  }

  private sealer(version: number): Promise<Sealer> {
    let s = this.sealers.get(version);
    if (!s) {
      const row = this.sql.all("SELECT version, kek_id, wrapped FROM keys WHERE version = ?", version)[0];
      if (!row) throw new VaultError(`Data key v${version} is gone: this history was erased.`);
      const w: WrappedDek = { version, kekId: row.kek_id as number, wrapped: row.wrapped as string };
      s = unwrapDek(this.ring, this.mustId(), w).then((raw) => Sealer.from(version, raw));
      this.sealers.set(version, s);
    }
    return s;
  }

  /** New events seal under a fresh data key; old versions stay readable. */
  async rotateDek(): Promise<number> {
    const version = this.currentVersion() + 1;
    const w = await wrapDek(this.ring, this.mustId(), version, randomKey());
    this.sql.all("INSERT INTO keys (version, kek_id, wrapped, created_at) VALUES (?, ?, ?, ?)", w.version, w.kekId, w.wrapped, this.now());
    return version;
  }

  /** Re-wraps every data key under the current KEK (after adding a KEK to the keyring). */
  async rewrap(): Promise<number> {
    const id = this.mustId();
    const rows = this.sql.all("SELECT version, kek_id, wrapped FROM keys");
    const out: WrappedDek[] = [];
    for (const r of rows) out.push(await rewrapDek(this.ring, id, { version: r.version as number, kekId: r.kek_id as number, wrapped: r.wrapped as string }));
    this.sql.tx(() => {
      for (const w of out) this.sql.all("UPDATE keys SET kek_id = ?, wrapped = ? WHERE version = ?", w.kekId, w.wrapped, w.version);
    });
    return out.length;
  }

  // ---- the log ----

  append(change: Change, meta: AppendMeta = {}): Promise<Appended> {
    const run = this.queue.then(() => this.appendNow(change, meta));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async appendNow(change: Change, meta: AppendMeta): Promise<Appended> {
    validate(change);
    const vaultId = change.type === "vault_created" ? change.vaultId : this.mustId();
    const contentHash = await sha256hex(canonical(change));
    const source = meta.source ?? "vault";
    const account = meta.account ?? "";
    const id = this.newId();
    const externalId = meta.externalId ?? id;
    const dup = this.sql.all("SELECT seq, hash FROM events WHERE source = ? AND account = ? AND external_id = ? AND content_hash = ?", source, account, externalId, contentHash)[0];
    if (dup) return { seq: dup.seq as number, hash: dup.hash as string, duplicate: true };

    const last = this.sql.all("SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1")[0];
    const seq = ((last?.seq as number | undefined) ?? 0) + 1;
    const prev = (last?.hash as string | undefined) ?? (await genesisHash(vaultId));
    const dekVersion = this.currentVersion();
    const header: Header = { seq, id, at: this.now(), type: change.type, source, account, externalId, contentHash, dekVersion };
    const sealer = await this.sealer(dekVersion);
    const sealed = await sealer.sealJson(change, aadOf(header));
    const hash = await linkHash(prev, header, sealed.nonce, sealed.ct);
    const project = await this.prepareProjection(change, seq, sealer, header.at);
    this.sql.tx(() => {
      this.sql.all(
        "INSERT INTO events (seq, id, at, type, source, account, external_id, content_hash, dek_version, nonce, ct, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        seq, id, header.at, header.type, source, account, externalId, contentHash, dekVersion, sealed.nonce, sealed.ct, prev, hash,
      );
      project();
    });
    return { seq, hash, duplicate: false };
  }

  async events(from = 1, limit = 1_000): Promise<{ header: Header; change: Change; hash: string }[]> {
    const rows = this.sql.all("SELECT * FROM events WHERE seq >= ? ORDER BY seq LIMIT ?", from, limit);
    const out: { header: Header; change: Change; hash: string }[] = [];
    for (const r of rows) {
      const header = headerOf(r);
      const change = await (await this.sealer(header.dekVersion)).openJson<Change>({ nonce: r.nonce as string, ct: r.ct as string }, aadOf(header));
      out.push({ header, change, hash: r.hash as string });
    }
    return out;
  }

  /** Checks the whole chain with no keys at all: anyone holding the rows can verify (invariant 3). */
  async verify(): Promise<{ ok: boolean; length: number; head: string | null; brokenAt?: number; reason?: string }> {
    const vaultId = this.id;
    if (!vaultId) return { ok: true, length: 0, head: null };
    let prev = await genesisHash(vaultId);
    let n = 0;
    for (let from = 1; ; ) {
      const rows = this.sql.all("SELECT * FROM events WHERE seq >= ? ORDER BY seq LIMIT 500", from);
      if (!rows.length) break;
      for (const r of rows) {
        n++;
        const h = headerOf(r);
        if (h.seq !== n) return { ok: false, length: n, head: prev, brokenAt: h.seq, reason: "gap in sequence" };
        if (r.prev_hash !== prev) return { ok: false, length: n, head: prev, brokenAt: h.seq, reason: "previous hash does not match" };
        const want = await linkHash(prev, h, r.nonce as string, r.ct as string);
        if (want !== r.hash) return { ok: false, length: n, head: prev, brokenAt: h.seq, reason: "hash does not match contents" };
        prev = want;
      }
      from = (rows[rows.length - 1].seq as number) + 1;
    }
    return { ok: true, length: n, head: n ? prev : null };
  }

  // ---- projections ----

  /** Async half (crypto, reads) first; the returned writer runs inside the append's transaction. */
  /** Blind-index tokens use the first data key, so they stay stable across data-key rotation. */
  private blind(s: string): Promise<string> {
    return this.sealer(1).then((x) => x.blind(s));
  }

  private async prepareProjection(change: Change, seq: number, sealer: Sealer, at: string): Promise<() => void> {
    switch (change.type) {
      case "record_upserted": {
        const r = change.record;
        const body = await sealer.sealJson(r, `record:${r.recordId}`);
        const text = r.trust === "flagged" ? r.title ?? "" : searchText(r);
        const keys = entityKeys(r);
        const resolved = await Promise.all(
          keys.map(async (k) => {
            const b = await this.blind(k.key);
            const candidate = `ent-${b.slice(0, 24)}`;
            return { ...k, blind: b, candidate, display: await sealer.sealJson(k.display, `entity:${candidate}`) };
          }),
        );
        const groups = sameParty(keys).map((g) => g.map((key) => resolved.find((x) => x.key === key)!.blind));
        const linkEntities = () => {
          this.sql.all("DELETE FROM links WHERE record_id = ?", r.recordId);
          const entityOf = new Map<string, string>();
          for (const k of resolved) {
            let id = this.sql.all("SELECT entity_id FROM entity_keys WHERE key_blind = ?", k.blind)[0]?.entity_id as string | undefined;
            if (!id) {
              id = k.candidate;
              this.sql.all("INSERT OR IGNORE INTO entities (entity_id, kind, display_nonce, display_ct) VALUES (?, ?, ?, ?)", id, k.kind, k.display.nonce, k.display.ct);
              this.sql.all("INSERT INTO entity_keys (key_blind, entity_id) VALUES (?, ?)", k.blind, id);
            }
            entityOf.set(k.blind, id);
            this.sql.all("INSERT OR IGNORE INTO links (entity_id, record_id, rel) VALUES (?, ?, ?)", id, r.recordId, k.rel);
          }
          // Same party under two keys (a Stripe customer and its billing email): one entity. The survivor is chosen
          // by kind (a person outranks a customer record), then id, so the result never depends on key randomness.
          const rank = (id: string) => ({ person: 0, org: 1, customer: 2 })[this.sql.all("SELECT kind FROM entities WHERE entity_id = ?", id)[0]?.kind as EntityKind] ?? 3;
          for (const g of groups) {
            const ids = [...new Set(g.map((b) => entityOf.get(b)!))].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
            const [target, ...others] = ids;
            for (const o of others) {
              this.sql.all("UPDATE entity_keys SET entity_id = ? WHERE entity_id = ?", target, o);
              this.sql.all("UPDATE OR IGNORE links SET entity_id = ? WHERE entity_id = ?", target, o);
              this.sql.all("DELETE FROM links WHERE entity_id = ?", o);
              this.sql.all("DELETE FROM entities WHERE entity_id = ?", o);
            }
          }
        };
        return () => {
          this.sql.all(
            `INSERT INTO records (record_id, kind, source, account, occurred_at, author_class, trust, deleted, event_seq, body_nonce, body_ct)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
             ON CONFLICT (record_id) DO UPDATE SET kind = excluded.kind, source = excluded.source, account = excluded.account,
               occurred_at = excluded.occurred_at, author_class = excluded.author_class, trust = excluded.trust, deleted = 0,
               event_seq = excluded.event_seq, body_nonce = excluded.body_nonce, body_ct = excluded.body_ct`,
            r.recordId, r.kind, r.source, r.account, r.occurredAt, r.authorClass, r.trust, seq, body.nonce, body.ct,
          );
          this.sql.all("DELETE FROM fts WHERE record_id = ?", r.recordId);
          if (text.trim()) this.sql.all("INSERT INTO fts (record_id, body) VALUES (?, ?)", r.recordId, text);
          linkEntities();
        };
      }
      case "record_deleted":
        return () => {
          this.sql.all("UPDATE records SET deleted = 1, event_seq = ? WHERE record_id = ?", seq, change.recordId);
          this.sql.all("DELETE FROM fts WHERE record_id = ?", change.recordId);
          this.sql.all("DELETE FROM links WHERE record_id = ?", change.recordId);
        };
      case "grant_added":
        return () => this.sql.all("INSERT OR REPLACE INTO grants (grant_id, client_id, body, revoked) VALUES (?, ?, ?, 0)", change.grant.grantId, change.grant.clientId, JSON.stringify(change.grant));
      case "grant_revoked":
        return () => this.sql.all("UPDATE grants SET revoked = 1 WHERE grant_id = ?", change.grantId);
      case "proposal_made": {
        const { type: _t, ...body } = change;
        const sealed = await sealer.sealJson(body, `proposal:${change.proposalId}`);
        return () => this.sql.all("INSERT OR REPLACE INTO proposals (proposal_id, client_id, status, at, body_nonce, body_ct) VALUES (?, ?, 'pending', ?, ?, ?)", change.proposalId, change.clientId, at, sealed.nonce, sealed.ct);
      }
      case "proposal_decided":
        return () => this.sql.all("UPDATE proposals SET status = ? WHERE proposal_id = ? AND status = 'pending'", change.approved ? "approved" : "rejected", change.proposalId);
      case "share_granted":
        return () => this.sql.all("INSERT OR REPLACE INTO shares (share_id, workspace_id, body, revoked) VALUES (?, ?, ?, 0)", change.share.shareId, change.share.workspaceId, JSON.stringify(change.share));
      case "share_revoked":
        return () => this.sql.all("UPDATE shares SET revoked = 1 WHERE share_id = ?", change.shareId);
      case "member_added":
        return () => this.sql.all("INSERT OR REPLACE INTO members (vault_id, name, active) VALUES (?, ?, 1)", change.vaultId, change.name);
      case "member_removed":
        return () => this.sql.all("UPDATE members SET active = 0 WHERE vault_id = ?", change.vaultId);
      case "base_rates_opt":
        return () => this.sql.all("INSERT OR REPLACE INTO meta (k, v) VALUES ('base_rates', ?)", change.optIn ? "in" : "out");
      case "forecast_bound": {
        const body: LedgerRow["body"] = { goal: change.goal, decisionId: change.decisionId, binding: change.binding, forecast: change.forecast, decisionType: change.decisionType ?? "other" };
        const s = await sealer.sealJson(body, `ledger:${change.forecastId}`);
        return () =>
          this.sql.all(
            "INSERT OR REPLACE INTO ledger (forecast_id, due, status, compass_task, event_seq, body_nonce, body_ct) VALUES (?, ?, 'open', NULL, ?, ?, ?)",
            change.forecastId, change.due, seq, s.nonce, s.ct,
          );
      }
      case "outcome_measured": {
        const row = await this.ledgerRow(change.forecastId);
        if (!row) return () => undefined;
        const { type: _t, forecastId: _f, ...outcome } = change;
        const s = await sealer.sealJson({ ...row.body, outcome }, `ledger:${change.forecastId}`);
        return () => this.sql.all("UPDATE ledger SET status = 'settled', event_seq = ?, body_nonce = ?, body_ct = ? WHERE forecast_id = ?", seq, s.nonce, s.ct, change.forecastId);
      }
      case "compass_linked":
        if (change.action !== "created") return () => undefined;
        return () => this.sql.all("UPDATE ledger SET compass_task = ? WHERE forecast_id = ?", change.taskId, change.forecastId);
      default:
        return () => undefined;
    }
  }

  /** Throws the projections away and folds the log again (invariant 2). */
  async rebuild(): Promise<number> {
    for (const t of PROJECTION_TABLES) this.sql.all(`DELETE FROM ${t}`);
    let n = 0;
    for (let from = 1; ; ) {
      const batch = await this.events(from, 500);
      if (!batch.length) break;
      for (const e of batch) {
        const w = await this.prepareProjection(e.change, e.header.seq, await this.sealer(this.currentVersion()), e.header.at);
        this.sql.tx(w);
        n++;
      }
      from = batch[batch.length - 1].header.seq + 1;
    }
    return n;
  }

  async records(q: { kind?: string; source?: string; from?: string; to?: string; includeDeleted?: boolean; limit?: number } = {}): Promise<RecordBody[]> {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (q.kind) (where.push("kind = ?"), params.push(q.kind));
    if (q.source) (where.push("source = ?"), params.push(q.source));
    if (q.from) (where.push("occurred_at >= ?"), params.push(q.from));
    if (q.to) (where.push("occurred_at < ?"), params.push(q.to));
    if (!q.includeDeleted) where.push("deleted = 0");
    params.push(Math.min(q.limit ?? 10_000, 50_000));
    const rows = this.sql.all(`SELECT * FROM records ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY occurred_at LIMIT ?`, ...params);
    const sealer = await this.sealer(this.currentVersion());
    const out: RecordBody[] = [];
    for (const r of rows) out.push(await this.openBody<RecordBody>(r, `record:${r.record_id}`, sealer));
    return out;
  }

  private async openBody<T>(r: Row, aad: string, current: Sealer): Promise<T> {
    // Bodies are re-sealed by rebuild under the current key; older rows may still be under an older version.
    const s: Sealed = { nonce: r.body_nonce as string, ct: r.body_ct as string };
    try {
      return await current.openJson<T>(s, aad);
    } catch {
      const seqRow = this.sql.all("SELECT dek_version FROM events WHERE seq = ?", r.event_seq as number)[0];
      return (await this.sealer(seqRow.dek_version as number)).openJson<T>(s, aad);
    }
  }

  async ledgerRow(forecastId: string): Promise<LedgerRow | null> {
    const r = this.sql.all("SELECT * FROM ledger WHERE forecast_id = ?", forecastId)[0];
    return r ? this.ledgerOf(r) : null;
  }

  async ledger(q: { status?: "open" | "settled"; dueBefore?: string } = {}): Promise<LedgerRow[]> {
    const where: string[] = [];
    const params: string[] = [];
    if (q.status) (where.push("status = ?"), params.push(q.status));
    if (q.dueBefore) (where.push("due <= ?"), params.push(q.dueBefore));
    const rows = this.sql.all(`SELECT * FROM ledger ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY due`, ...params);
    const out: LedgerRow[] = [];
    for (const r of rows) out.push(await this.ledgerOf(r));
    return out;
  }

  private async ledgerOf(r: Row): Promise<LedgerRow> {
    return {
      forecastId: r.forecast_id as string,
      due: r.due as string,
      status: r.status as LedgerRow["status"],
      compassTask: (r.compass_task as string | null) ?? null,
      body: await this.openBody<LedgerRow["body"]>(r, `ledger:${r.forecast_id}`, await this.sealer(this.currentVersion())),
    };
  }

  // ---- search, records by id, entities ----

  /** Keyword search (BM25) over non-deleted records; `filter` decides, per record, what a caller may see. */
  async search(q: string, opts: { kinds?: RecordKind[]; sources?: string[]; limit?: number; filter?: (r: RecordBody) => boolean } = {}): Promise<{ record: RecordBody; score: number }[]> {
    const fq = ftsQuery(q);
    if (!fq) return [];
    const where = ["fts MATCH ?", "r.deleted = 0"];
    const params: (string | number)[] = [fq];
    if (opts.kinds?.length) (where.push(`r.kind IN (${opts.kinds.map(() => "?").join(",")})`), params.push(...opts.kinds));
    if (opts.sources?.length) (where.push(`r.source IN (${opts.sources.map(() => "?").join(",")})`), params.push(...opts.sources));
    const limit = Math.min(opts.limit ?? 10, 50);
    // Over-fetch so a grant filter applied after decryption still fills the page.
    const rows = this.sql.all(`SELECT r.*, bm25(fts) AS score FROM fts JOIN records r ON r.record_id = fts.record_id WHERE ${where.join(" AND ")} ORDER BY score LIMIT ?`, ...params, limit * 4);
    const sealer = await this.sealer(this.currentVersion());
    const out: { record: RecordBody; score: number }[] = [];
    for (const row of rows) {
      const record = await this.openBody<RecordBody>(row, `record:${row.record_id}`, sealer);
      if (opts.filter && !opts.filter(record)) continue;
      out.push({ record, score: Math.round(-(row.score as number) * 1000) / 1000 });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Whether a record exists in the projection, is deleted, and the event that last changed it. */
  recordMeta(recordId: string): { deleted: boolean; eventSeq: number } | null {
    const r = this.sql.all("SELECT deleted, event_seq FROM records WHERE record_id = ?", recordId)[0];
    return r ? { deleted: r.deleted === 1, eventSeq: r.event_seq as number } : null;
  }

  async record(recordId: string): Promise<RecordBody | null> {
    const row = this.sql.all("SELECT * FROM records WHERE record_id = ? AND deleted = 0", recordId)[0];
    return row ? this.openBody<RecordBody>(row, `record:${recordId}`, await this.sealer(this.currentVersion())) : null;
  }

  /** Finds an entity by one of its keys ("email:…", "domain:…", "stripe:cus_…") or by its id. */
  async entity(ref: string): Promise<{ entityId: string; kind: EntityKind; display: string; links: { recordId: string; rel: string }[] } | null> {
    const id = ref.startsWith("ent-") ? ref : ((this.sql.all("SELECT entity_id FROM entity_keys WHERE key_blind = ?", await this.blind(ref.trim().toLowerCase()))[0]?.entity_id as string | undefined) ?? null);
    if (!id) return null;
    const e = this.sql.all("SELECT * FROM entities WHERE entity_id = ?", id)[0];
    if (!e) return null;
    const display = await (await this.sealer(1)).openJson<string>({ nonce: e.display_nonce as string, ct: e.display_ct as string }, `entity:${id}`).catch(async () => (await this.sealer(this.currentVersion())).openJson<string>({ nonce: e.display_nonce as string, ct: e.display_ct as string }, `entity:${id}`));
    const links = this.sql.all("SELECT record_id, rel FROM links WHERE entity_id = ? ORDER BY record_id LIMIT 500", id).map((l) => ({ recordId: l.record_id as string, rel: l.rel as string }));
    return { entityId: id, kind: e.kind as EntityKind, display, links };
  }

  /** The entities a record links to. */
  entitiesOf(recordId: string): { entityId: string; rel: string }[] {
    return this.sql.all("SELECT entity_id, rel FROM links WHERE record_id = ?", recordId).map((l) => ({ entityId: l.entity_id as string, rel: l.rel as string }));
  }

  /** Records linked to any of these entity keys (for shares scoped to a customer or company). */
  async recordIdsForKeys(keys: string[]): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const k of keys) {
      const ent = await this.entity(k);
      for (const l of ent?.links ?? []) ids.add(l.recordId);
    }
    return ids;
  }

  // ---- grants, proposals, shares ----

  grants(includeRevoked = false): (Grant & { revoked: boolean })[] {
    return this.sql.all(`SELECT body, revoked FROM grants ${includeRevoked ? "" : "WHERE revoked = 0"} ORDER BY grant_id`).map((r) => ({ ...(JSON.parse(r.body as string) as Grant), revoked: r.revoked === 1 }));
  }

  /** The live grant for a client, if any: not revoked, not expired. */
  grantFor(clientId: string): Grant | null {
    const now = Date.parse(this.now());
    return this.grants().find((g) => g.clientId === clientId && (g.expiresAt === null || Date.parse(g.expiresAt) > now)) ?? null;
  }

  async proposals(status?: "pending" | "approved" | "rejected"): Promise<{ proposalId: string; clientId: string; status: string; at: string; kind: string; title: string; text: string; subject: string }[]> {
    const rows = this.sql.all(`SELECT * FROM proposals ${status ? "WHERE status = ?" : ""} ORDER BY at`, ...(status ? [status] : []));
    const sealer = await this.sealer(this.currentVersion());
    const out = [];
    for (const r of rows) {
      const b = await this.openBody<{ kind: string; title: string; text: string; subject: string }>(r, `proposal:${r.proposal_id}`, sealer);
      out.push({ proposalId: r.proposal_id as string, clientId: r.client_id as string, status: r.status as string, at: r.at as string, kind: b.kind, title: b.title, text: b.text, subject: b.subject });
    }
    return out;
  }

  shares(includeRevoked = false): (Share & { revoked: boolean })[] {
    return this.sql.all(`SELECT body, revoked FROM shares ${includeRevoked ? "" : "WHERE revoked = 0"}`).map((r) => ({ ...(JSON.parse(r.body as string) as Share), revoked: r.revoked === 1 }));
  }

  members(): { vaultId: string; name: string; active: boolean }[] {
    return this.sql.all("SELECT * FROM members ORDER BY vault_id").map((r) => ({ vaultId: r.vault_id as string, name: r.name as string, active: r.active === 1 }));
  }

  /** Records whose projection changed after `seq` (upserts and deletions), oldest first: drives sharing and embeddings. */
  async changedSince(seq: number, limit = 500): Promise<{ record: RecordBody; deleted: boolean; eventSeq: number }[]> {
    const rows = this.sql.all("SELECT * FROM records WHERE event_seq > ? ORDER BY event_seq LIMIT ?", seq, limit);
    const sealer = await this.sealer(this.currentVersion());
    const out = [];
    for (const r of rows) out.push({ record: await this.openBody<RecordBody>(r, `record:${r.record_id}`, sealer), deleted: r.deleted === 1, eventSeq: r.event_seq as number });
    return out;
  }

  baseRatesOptIn(): boolean {
    return this.sql.all("SELECT v FROM meta WHERE k = 'base_rates'")[0]?.v === "in";
  }

  // ---- operational state ----

  async setSecret(name: string, value: string): Promise<void> {
    const s = await (await this.sealer(this.currentVersion())).sealJson(value, `secret:${name}`);
    this.sql.all("INSERT OR REPLACE INTO secrets (name, nonce, ct) VALUES (?, ?, ?)", name, s.nonce, s.ct);
  }

  async secret(name: string): Promise<string | null> {
    const r = this.sql.all("SELECT nonce, ct FROM secrets WHERE name = ?", name)[0];
    if (!r) return null;
    const s: Sealed = { nonce: r.nonce as string, ct: r.ct as string };
    for (const v of this.sql.all("SELECT version FROM keys ORDER BY version DESC")) {
      try {
        return await (await this.sealer(v.version as number)).openJson<string>(s, `secret:${name}`);
      } catch {
        /* sealed under an older key: try the next */
      }
    }
    throw new VaultError(`Secret ${name} cannot be opened.`);
  }

  /** Names of sealed secrets under a prefix (e.g. "push:"), never their values. */
  secretNames(prefix: string): string[] {
    return this.sql.all("SELECT name FROM secrets WHERE substr(name, 1, ?) = ? ORDER BY name", prefix.length, prefix).map((r) => r.name as string);
  }

  deleteSecret(name: string): void {
    this.sql.all("DELETE FROM secrets WHERE name = ?", name);
  }

  cursor(connector: string, account: string): { cursor: string | null; lastOkAt: string | null; error: string | null } {
    const r = this.sql.all("SELECT cursor, last_ok_at, error FROM cursors WHERE connector = ? AND account = ?", connector, account)[0];
    return { cursor: (r?.cursor as string | null) ?? null, lastOkAt: (r?.last_ok_at as string | null) ?? null, error: (r?.error as string | null) ?? null };
  }

  setCursor(connector: string, account: string, v: { cursor?: string | null; ok?: boolean; error?: string | null }): void {
    const cur = this.cursor(connector, account);
    this.sql.all(
      "INSERT OR REPLACE INTO cursors (connector, account, cursor, last_ok_at, error) VALUES (?, ?, ?, ?, ?)",
      connector, account, v.cursor === undefined ? cur.cursor : v.cursor, v.ok ? this.now() : cur.lastOkAt, v.error === undefined ? null : v.error,
    );
  }

  connectors(): { connector: string; account: string; lastOkAt: string | null; error: string | null }[] {
    // Internal cursors (share outboxes, embeddings) are not sources.
    return this.sql.all("SELECT connector, account, last_ok_at, error FROM cursors WHERE connector NOT IN ('share', 'vectors') ORDER BY connector").map((r) => ({
      connector: r.connector as string, account: r.account as string, lastOkAt: (r.last_ok_at as string | null) ?? null, error: (r.error as string | null) ?? null,
    }));
  }

  /** Every read and admin action is recorded (invariant 7). */
  audit(subject: string, action: string, detail: Record<string, unknown> = {}): void {
    this.sql.all("INSERT INTO audit (at, subject, action, detail) VALUES (?, ?, ?, ?)", this.now(), subject.slice(0, 200), action.slice(0, 100), JSON.stringify(detail).slice(0, 2_000));
  }

  auditLog(limit = 100): { at: string; subject: string; action: string; detail: unknown }[] {
    return this.sql.all("SELECT at, subject, action, detail FROM audit ORDER BY seq DESC LIMIT ?", Math.min(limit, 1_000)).map((r) => ({
      at: r.at as string, subject: r.subject as string, action: r.action as string, detail: JSON.parse(r.detail as string),
    }));
  }

  /** Crypto-shredding first (keys and credentials), then every row (invariant 10). */
  erase(): void {
    this.sql.tx(() => {
      this.sql.all("DELETE FROM keys");
      this.sql.all("DELETE FROM secrets");
      for (const t of ALL_TABLES) this.sql.all(`DELETE FROM ${t}`);
    });
    this.sealers.clear();
  }
}

export function headerOf(r: Row): Header {
  return {
    seq: r.seq as number,
    id: r.id as string,
    at: r.at as string,
    type: r.type as Header["type"],
    source: r.source as string,
    account: r.account as string,
    externalId: r.external_id as string,
    contentHash: r.content_hash as string,
    dekVersion: r.dek_version as number,
  };
}
