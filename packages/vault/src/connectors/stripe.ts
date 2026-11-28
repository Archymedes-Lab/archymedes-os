import { hmacHex, safeEqual } from "../bytes";
import type { RecordBody } from "../events";
import type { Connector, Delta, Fetch } from "./types";
import { ConnectorError } from "./types";

/**
 * Stripe, read-only (a restricted key with Charges: read and Events: read is enough).
 *
 * - First run backfills charges page by page from `since` (default ~13 months).
 * - After that it follows the Events API (charge.succeeded / refunded / updated / captured / failed) from the
 *   last cursor. Stripe keeps events for 30 days; a cursor older than that falls back to a charges backfill.
 * - Webhooks only wake a sync; the push body is never stored (architecture §6).
 * - Replays are harmless: the vault drops an identical record (invariant 4), and a changed charge (a refund)
 *   becomes a new version of the same record.
 */

const API = "https://api.stripe.com/v1";
const EVENT_TYPES = ["charge.succeeded", "charge.refunded", "charge.updated", "charge.captured", "charge.failed"];
const EVENTS_RETENTION_S = 29 * 86_400;

type Cursor = { mode: "backfill"; since: number; startedAt: number; startingAfter?: string } | { mode: "events"; gte: number };

interface StripeCharge {
  id: string;
  object: "charge";
  amount: number;
  amount_refunded: number;
  currency: string;
  status: "succeeded" | "pending" | "failed";
  created: number;
  customer: string | null;
  description: string | null;
  invoice?: string | null;
  metadata?: Record<string, string>;
  paid?: boolean;
  refunded?: boolean;
  livemode?: boolean;
  receipt_email?: string | null;
  billing_details?: { email?: string | null; name?: string | null } | null;
}

export function chargeRecord(ch: StripeCharge, account: string): RecordBody {
  return {
    recordId: `stripe:${account}:${ch.id}`,
    kind: "payment",
    source: "stripe",
    account,
    externalId: ch.id,
    occurredAt: new Date(ch.created * 1000).toISOString(),
    authorClass: "internal",
    trust: "verified",
    title: (ch.description ?? "").slice(0, 200) || `Charge ${ch.id}`,
    data: {
      amount: ch.amount,
      amountRefunded: ch.amount_refunded,
      currency: ch.currency,
      status: ch.status,
      customer: ch.customer,
      invoice: ch.invoice ?? null,
      metadata: ch.metadata ?? {},
      refunded: Boolean(ch.refunded),
      livemode: Boolean(ch.livemode),
      // The payer, so the entity graph can join this customer to the same person in Calendar or Drive.
      email: ch.billing_details?.email ?? ch.receipt_email ?? null,
      name: ch.billing_details?.name ?? null,
    },
  };
}

export interface StripeOptions {
  /** Restricted or secret key. */
  key: string;
  account: string;
  fetch?: Fetch;
  /** Unix seconds; how far back the first backfill reaches. */
  since?: number;
  /** Pages per delta call (100 items each), so one call stays well inside a request's limits. */
  maxPages?: number;
  nowSec?: () => number;
}

export function stripeConnector(o: StripeOptions): Connector {
  const doFetch = o.fetch ?? ((u, i) => fetch(u, i));
  const nowSec = o.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const maxPages = o.maxPages ?? 5;

  async function get<T>(path: string, params: [string, string][]): Promise<T> {
    const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const r = await doFetch(`${API}${path}?${qs}`, { headers: { Authorization: `Bearer ${o.key}`, "Stripe-Version": "2024-06-20" }, signal: AbortSignal.timeout(20_000) });
    const body = (await r.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (r.status === 401 || r.status === 403) throw new ConnectorError("unauthorized", body.error?.message ?? "Stripe refused the key", false);
    if (r.status === 429 || r.status >= 500) throw new ConnectorError("unavailable", `Stripe answered ${r.status}`, true);
    if (!r.ok) throw new ConnectorError("invalid", body.error?.message ?? `Stripe answered ${r.status}`, false);
    return body;
  }

  return {
    id: "stripe",
    account: o.account,
    async delta(raw): Promise<Delta> {
      const now = nowSec();
      let cur: Cursor = raw ? (JSON.parse(raw) as Cursor) : { mode: "backfill", since: o.since ?? now - 400 * 86_400, startedAt: now };
      if (cur.mode === "events" && now - cur.gte > EVENTS_RETENTION_S) cur = { mode: "backfill", since: cur.gte, startedAt: now };

      if (cur.mode === "backfill") {
        const records: RecordBody[] = [];
        let after = cur.startingAfter;
        for (let p = 0; p < maxPages; p++) {
          const page = await get<{ data: StripeCharge[]; has_more: boolean }>("/charges", [
            ["limit", "100"], ["created[gte]", String(cur.since)], ["created[lte]", String(cur.startedAt)], ...(after ? [["starting_after", after] as [string, string]] : []),
          ]);
          records.push(...page.data.map((c) => chargeRecord(c, o.account)));
          if (!page.has_more || !page.data.length) {
            // Done: follow events from the moment the backfill started (gte + idempotent records = no gap).
            return { records, next: JSON.stringify({ mode: "events", gte: cur.startedAt } satisfies Cursor), more: false };
          }
          after = page.data[page.data.length - 1].id;
        }
        return { records, next: JSON.stringify({ ...cur, startingAfter: after } satisfies Cursor), more: true };
      }

      // Events come newest first; walk back to the cursor, then apply oldest first.
      const events: { created: number; data: { object: StripeCharge } }[] = [];
      let after: string | undefined;
      let more = false;
      for (let p = 0; p < maxPages; p++) {
        const page = await get<{ data: { id: string; created: number; data: { object: StripeCharge } }[]; has_more: boolean }>("/events", [
          ["limit", "100"], ["created[gte]", String(cur.gte)], ...EVENT_TYPES.map((t) => ["types[]", t] as [string, string]), ...(after ? [["starting_after", after] as [string, string]] : []),
        ]);
        events.push(...page.data);
        if (!page.has_more || !page.data.length) break;
        after = page.data[page.data.length - 1].id;
        if (p === maxPages - 1) more = true;
      }
      events.sort((a, b) => a.created - b.created);
      const records = events.filter((e) => e.data?.object?.object === "charge").map((e) => chargeRecord(e.data.object, o.account));
      // With more pages left, keep the cursor: the next call reads the same window again (replays are no-ops).
      const gte = more ? cur.gte : Math.max(cur.gte, ...events.map((e) => e.created));
      return { records, next: JSON.stringify({ mode: "events", gte } satisfies Cursor), more };
    },
  };
}

/**
 * Verifies a Stripe webhook signature (`Stripe-Signature: t=…,v1=…`): HMAC-SHA256 of `${t}.${rawBody}` with the
 * endpoint's signing secret, within a tolerance window against replays.
 */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > toleranceSec) return false;
  const want = await hmacHex(secret, `${t}.${rawBody}`);
  return sigs.some((s) => safeEqual(s, want));
}
