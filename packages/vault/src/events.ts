/**
 * The vocabulary of change. Every fact the vault holds is the fold of these events; correcting something is a new
 * event, never an edit, so the history of why the context looks the way it does is always there.
 */

export type AuthorClass = "self" | "internal" | "external";
export type Trust = "verified" | "unverified" | "flagged";
export type RecordKind = "payment" | "event" | "file" | "email" | "note" | "customer" | "decision" | "message" | "task";

export interface RecordBody {
  recordId: string;
  kind: RecordKind;
  source: string;
  account: string;
  externalId: string;
  occurredAt: string;
  authorClass: AuthorClass;
  trust: Trust;
  title?: string;
  /** Source fields, normalized by the connector. Sealed at rest. */
  data: Record<string, unknown>;
}

/** What a forecast is measured by: a query over vault records (architecture §14.1). */
export interface Binding {
  metric: "stripe_net_revenue" | "stripe_payment_count" | "calendar_meetings";
  /** ISO 4217, for revenue; amounts are minor units. */
  currency?: string;
  from: string;
  to: string;
  filter?: { customers?: string[]; metadata?: Record<string, string>; titleIncludes?: string; attendeeDomain?: string };
}

export interface ForecastSpec {
  /** Expected value, in the metric's unit (minor currency units or a count). */
  expected: number;
  /** A plausible range: about an 80% interval. */
  low: number;
  high: number;
  /** The goal's target, if any, and the forecast's probability of reaching it (for the Brier score). */
  target?: number;
  pHit?: number;
}

/** What one AI client may read (architecture §8). Deny by default: no grant, no bytes. */
export interface Grant {
  grantId: string;
  /** The OAuth client (CIMD URL or DCR id) the grant is for. */
  clientId: string;
  /** Empty = every source. */
  sources: string[];
  /** Empty = every kind. */
  kinds: RecordKind[];
  /** Whether outsider-authored text may be returned (flagged items never are). */
  externalOk: boolean;
  /** Whether the client may call `propose`. */
  propose: boolean;
  expiresAt: string | null;
}

/** What a person shares into a company workspace: a live query, not a copy. */
export interface Share {
  shareId: string;
  workspaceId: string;
  kinds: RecordKind[];
  sources: string[];
  /** Only records linked to these entity keys (e.g. "domain:acme.com"); empty = all matching kinds/sources. */
  entities: string[];
}

export type DecisionType = "pricing" | "channel" | "hiring" | "product" | "partnership" | "fundraising" | "operations" | "other";
export const DECISION_TYPES: DecisionType[] = ["pricing", "channel", "hiring", "product", "partnership", "fundraising", "operations", "other"];

export type Change =
  | { type: "vault_created"; vaultId: string; owner: string }
  | { type: "record_upserted"; record: RecordBody }
  | { type: "record_deleted"; recordId: string; reason: string }
  | { type: "connector_set"; connector: string; account: string }
  | { type: "connector_removed"; connector: string; account: string }
  | {
      type: "decision_recorded";
      decisionId: string;
      title: string;
      pick: string | null;
      verdict: string;
      confidence: number | null;
      stable: boolean;
      ranking: { id: string; score: number }[];
      options: { id: string; label: string }[];
      reasons: string[];
      ai: { provider: string; model: string } | null;
      aftermath: { likely: string; goodTurn: string; hardTurn: string }[] | null;
    }
  | { type: "forecast_bound"; forecastId: string; decisionId: string | null; goal: string; binding: Binding; forecast: ForecastSpec; due: string; decisionType?: DecisionType }
  | {
      type: "outcome_measured";
      forecastId: string;
      value: number;
      records: number;
      measuredAt: string;
      result: "much-worse" | "worse" | "as-expected" | "better" | "much-better";
      realised: number | null;
      inRange: boolean;
      hit: boolean | null;
      brier: number | null;
    }
  | { type: "compass_linked"; forecastId: string; taskId: string; action: "created" | "done" | "debriefed" | "failed"; detail?: string }
  | { type: "grant_added"; grant: Grant }
  | { type: "grant_revoked"; grantId: string }
  | { type: "proposal_made"; proposalId: string; clientId: string; subject: string; kind: "note" | "task" | "decision"; title: string; text: string }
  | { type: "proposal_decided"; proposalId: string; approved: boolean; by: string }
  | { type: "share_granted"; share: Share }
  | { type: "share_revoked"; shareId: string }
  | { type: "base_rates_opt"; optIn: boolean }
  | { type: "member_added"; vaultId: string; name: string }
  | { type: "member_removed"; vaultId: string }
  | { type: "base_rate_contributed"; forecastId: string; decisionType: DecisionType };

export type ChangeType = Change["type"];

const MAX_TEXT = 4_000;
const ID = /^[\w:.@-]{1,200}$/;
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/;

const bad = (m: string): never => {
  throw new Error(`Invalid change: ${m}`);
};

/** Validates a change before it is sealed; control characters are refused in text (prompt-injection hygiene). */
export function validate(c: Change): Change {
  const text = (s: unknown, field: string, max = MAX_TEXT) => {
    if (typeof s !== "string" || s.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) bad(field);
  };
  const id = (s: unknown, field: string) => (typeof s === "string" && ID.test(s)) || bad(field);
  const iso = (s: unknown, field: string) => (typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(s))) || bad(field);
  const num = (n: unknown, field: string) => (typeof n === "number" && Number.isFinite(n)) || bad(field);
  switch (c.type) {
    case "vault_created":
      id(c.vaultId, "vaultId");
      text(c.owner, "owner", 200);
      break;
    case "record_upserted": {
      const r = c.record;
      id(r.recordId, "recordId");
      id(r.externalId, "externalId");
      text(r.source, "source", 40);
      text(r.account, "account", 200);
      iso(r.occurredAt, "occurredAt");
      if (r.title !== undefined) text(r.title, "title", 500);
      if (!["self", "internal", "external"].includes(r.authorClass)) bad("authorClass");
      if (!["verified", "unverified", "flagged"].includes(r.trust)) bad("trust");
      if (JSON.stringify(r.data).length > 64_000) bad("data too large");
      break;
    }
    case "record_deleted":
      id(c.recordId, "recordId");
      text(c.reason, "reason", 300);
      break;
    case "connector_set":
    case "connector_removed":
      text(c.connector, "connector", 40);
      text(c.account, "account", 200);
      break;
    case "decision_recorded":
      id(c.decisionId, "decisionId");
      text(c.title, "title", 200);
      break;
    case "forecast_bound": {
      id(c.forecastId, "forecastId");
      text(c.goal, "goal", 300);
      iso(c.binding.from, "binding.from");
      iso(c.binding.to, "binding.to");
      iso(c.due, "due");
      if (Date.parse(c.binding.from) >= Date.parse(c.binding.to)) bad("binding window is empty");
      const f = c.forecast;
      num(f.expected, "expected");
      num(f.low, "low");
      num(f.high, "high");
      if (!(f.low <= f.expected && f.expected <= f.high)) bad("forecast must satisfy low <= expected <= high");
      if (f.pHit !== undefined && !(f.pHit >= 0 && f.pHit <= 1)) bad("pHit must be 0-1");
      if (f.pHit !== undefined && f.target === undefined) bad("pHit needs a target");
      if (c.binding.metric === "stripe_net_revenue" && !/^[a-z]{3}$/.test(c.binding.currency ?? "")) bad("revenue needs a 3-letter lowercase currency");
      if (c.decisionType !== undefined && !DECISION_TYPES.includes(c.decisionType)) bad("decisionType");
      break;
    }
    case "outcome_measured":
      id(c.forecastId, "forecastId");
      num(c.value, "value");
      iso(c.measuredAt, "measuredAt");
      break;
    case "compass_linked":
      id(c.forecastId, "forecastId");
      text(c.taskId, "taskId", 100);
      break;
    case "grant_added": {
      const g = c.grant;
      id(g.grantId, "grantId");
      text(g.clientId, "clientId", 500);
      if (!g.clientId) bad("clientId");
      if (g.expiresAt !== null) iso(g.expiresAt, "expiresAt");
      break;
    }
    case "grant_revoked":
      id(c.grantId, "grantId");
      break;
    case "proposal_made":
      id(c.proposalId, "proposalId");
      text(c.title, "title", 200);
      text(c.text, "text", 4_000);
      if (!["note", "task", "decision"].includes(c.kind)) bad("kind");
      break;
    case "proposal_decided":
      id(c.proposalId, "proposalId");
      break;
    case "share_granted":
      id(c.share.shareId, "shareId");
      id(c.share.workspaceId, "workspaceId");
      break;
    case "share_revoked":
      id(c.shareId, "shareId");
      break;
    case "base_rates_opt":
      break;
    case "member_added":
      id(c.vaultId, "vaultId");
      text(c.name, "name", 200);
      break;
    case "member_removed":
      id(c.vaultId, "vaultId");
      break;
    case "base_rate_contributed":
      id(c.forecastId, "forecastId");
      if (!DECISION_TYPES.includes(c.decisionType)) bad("decisionType");
      break;
    default:
      bad(`unknown type ${(c as { type: string }).type}`);
  }
  return c;
}
