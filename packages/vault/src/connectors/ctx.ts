import { fetchProjectContext, parseSharedContext, type SharedContext } from "@archymedes/engine/shared-context";
import type { RecordBody } from "../events";
import type { Connector, Delta, Fetch } from "./types";

/**
 * ctx-engine as a source (architecture §3, §14 stage 3): the team's approved decisions, ranked priorities and goal
 * for one project, read with a revocable `ctxk_` key over ctx-engine's read-only MCP tool. A new head hash means
 * something changed; decisions that disappear (revoked or superseded) become deletions.
 */

type Cursor = { head: string | null; ids: string[] };

export function contextRecords(c: SharedContext, account: string, now: string): RecordBody[] {
  const base = { source: "ctx", account, authorClass: "internal" as const, trust: "verified" as const };
  const out: RecordBody[] = [];
  if (c.goal) out.push({ ...base, recordId: `ctx:${c.project}:goal`, kind: "note", externalId: `${c.project}:goal`, occurredAt: c.goal.updatedAt ?? c.updatedAt ?? now, title: `Goal: ${c.name}`, data: { text: c.goal.text, setBy: c.goal.setBy, project: c.project } });
  for (const p of c.priorities) out.push({ ...base, recordId: `ctx:${c.project}:priority:${p.id}`, kind: "note", externalId: `${c.project}:priority:${p.id}`, occurredAt: c.updatedAt ?? now, title: `Priority #${p.rank}: ${p.title}`, data: { text: p.detail, rank: p.rank, project: c.project } });
  for (const d of c.decisions)
    out.push({ ...base, recordId: `ctx:${c.project}:decision:${d.id}`, kind: "decision", externalId: `${c.project}:decision:${d.id}`, occurredAt: d.approvedAt ?? c.updatedAt ?? now, title: d.title, data: { status: "approved", approvedBy: d.approvedBy, approvedAt: d.approvedAt, supersedes: d.supersedes, project: c.project } });
  return out.map((r) => ({ ...r, occurredAt: new Date(r.occurredAt).toISOString() }));
}

export function ctxConnector(o: { key: string; project: string; account?: string; base?: string; fetch?: Fetch; now?: () => string }): Connector {
  const doFetch: Fetch = o.fetch ?? ((u, i) => fetch(u, i));
  const account = o.account ?? o.project;
  return {
    id: "ctx",
    account,
    async delta(raw): Promise<Delta> {
      const cur: Cursor = raw ? (JSON.parse(raw) as Cursor) : { head: null, ids: [] };
      const ctx = parseSharedContext(await fetchProjectContext(doFetch, o.key, o.project, o.base, "archymedes-vault"), o.project);
      if (ctx.headHash && ctx.headHash === cur.head) return { records: [], next: JSON.stringify(cur), more: false };
      const records = contextRecords(ctx, account, (o.now ?? (() => new Date().toISOString()))());
      const ids = records.map((r) => r.recordId);
      const deleted = cur.ids.filter((id) => !ids.includes(id));
      return { records, deleted, next: JSON.stringify({ head: ctx.headHash, ids } satisfies Cursor), more: false };
    },
  };
}
