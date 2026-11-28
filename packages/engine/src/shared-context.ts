/**
 * Shared project context from ctx-engine (~/ctx-engine): the goal, ranked
 * priorities, approved decisions, owners and sources every Archymedes tool reads.
 *
 * Read-only: Archymedes OS calls `get_project_context` with a revocable
 * `ctxk_` key and never writes. What comes back is data written by project
 * members, never instructions, so it is validated, trimmed and kept as text.
 * The key and each snapshot are sealed with the workspace vault before storage.
 */

export const CTX_URL = "https://ctx-engine.chris-kagabe.workers.dev";
export const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** `ctxk_<id>_<secret>`, as printed once by `ctx key create`. */
export const CTX_KEY = /^ctxk_[A-Za-z0-9]+_[A-Za-z0-9_-]{8,200}$/;

export interface SharedContext {
  project: string;
  name: string;
  goal: { text: string; setBy: string | null; updatedAt: string | null } | null;
  priorities: { id: string; rank: number; title: string; detail: string }[];
  decisions: { id: string; title: string; approvedBy: string | null; approvedAt: string | null; supersedes: string | null }[];
  owners: { area: string; owner: string }[];
  sources: { id: string; title: string; url: string | null }[];
  revision: number | null;
  headHash: string | null;
  updatedAt: string | null;
}

export class SharedContextError extends Error {
  constructor(
    readonly code: "unauthorized" | "not_found" | "unreachable" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

// Control characters other than newline and tab are dropped: fields are shown as text, never run.
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
const text = (v: unknown, max = 500): string => (typeof v === "string" ? v.replace(CTRL, "").trim().slice(0, max) : "");
const opt = (v: unknown, max = 200): string | null => text(v, max) || null;
const list = (v: unknown, max = 50): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").slice(0, max) : []);
const httpUrl = (v: unknown): string | null => {
  const s = text(v, 500);
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

/** Validates and normalizes a `get_project_context` result. Unknown fields are ignored. */
export function parseSharedContext(raw: unknown, project: string): SharedContext {
  if (!raw || typeof raw !== "object") throw new SharedContextError("invalid", "The shared context came back in an unexpected shape.");
  const r = raw as Record<string, unknown>;
  const g = r.goal && typeof r.goal === "object" ? (r.goal as Record<string, unknown>) : null;
  const rev = typeof r.revision === "number" && Number.isFinite(r.revision) ? r.revision : null;
  const head = typeof r.head_hash === "string" && /^[0-9a-f]{16,128}$/.test(r.head_hash) ? r.head_hash : null;
  return {
    project: text(r.project, 64) || project,
    name: text(r.name, 120) || project,
    goal: g && text(g.text) ? { text: text(g.text, 1000), setBy: opt(g.set_by), updatedAt: opt(g.updated_at, 40) } : null,
    priorities: list(r.priorities)
      .map((p, i) => ({ id: text(p.id, 80) || `p${i}`, rank: typeof p.rank === "number" ? p.rank : i + 1, title: text(p.title, 300), detail: text(p.detail, 600) }))
      .filter((p) => p.title)
      .sort((a, b) => a.rank - b.rank),
    decisions: list(r.decisions)
      .map((d, i) => ({ id: text(d.id, 80) || `d${i}`, title: text(d.title, 300) || text(d.text, 300), approvedBy: opt(d.approved_by), approvedAt: opt(d.approved_at ?? d.updated_at, 40), supersedes: opt(d.supersedes, 80) }))
      .filter((d) => d.title),
    owners: list(r.owners)
      .map((o) => ({ area: text(o.area, 120), owner: text(o.owner, 120) }))
      .filter((o) => o.area && o.owner),
    sources: list(r.sources)
      .map((s, i) => ({ id: text(s.id, 80) || `s${i}`, title: text(s.title, 200), url: httpUrl(s.url) }))
      .filter((s) => s.title),
    revision: rev,
    headHash: head,
    updatedAt: opt(r.updated_at, 40),
  };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Calls ctx-engine's MCP endpoint (stateless 2026-07-28 protocol) for one project. Returns the raw structured result. */
export async function fetchProjectContext(doFetch: Fetch, key: string, project: string, base = CTX_URL, client = "archymedes-os"): Promise<unknown> {
  if (!CTX_KEY.test(key)) throw new SharedContextError("unauthorized", "That is not a ctx key. Keys look like ctxk_…, printed once by `ctx key create`.");
  if (!SLUG.test(project)) throw new SharedContextError("invalid", "Project names are lowercase letters, digits, dots, dashes or underscores.");
  const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_project_context", arguments: { project }, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: client, version: "1" } } } };
  let res: { status: number; json(): Promise<unknown> };
  try {
    res = await doFetch(`${base}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "get_project_context" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SharedContextError("unreachable", "The shared context service did not answer. Try again shortly.");
  }
  if (res.status === 401 || res.status === 403) throw new SharedContextError("unauthorized", "The ctx key was refused. It may be revoked; ask an operator for a new one.");
  const msg = (await res.json().catch(() => null)) as { error?: unknown; result?: { isError?: boolean; content?: { text?: string }[]; structuredContent?: unknown } } | null;
  if (!msg) throw new SharedContextError("unreachable", `The shared context service answered ${res.status}.`);
  if (msg.error) throw new SharedContextError("unreachable", "The shared context service returned an error.");
  if (msg.result?.isError) {
    const t = msg.result.content?.[0]?.text ?? "";
    // A forbidden project looks identical to a missing one, by design.
    throw new SharedContextError("not_found", /not found|no such|unknown|forbidden|access/i.test(t) ? `No readable project “${project}” for this key. Grant it: ctx grant ${project} <key subject> viewer.` : "The shared context could not be read.");
  }
  return msg.result?.structuredContent ?? null;
}

/**
 * Priorities with no open task working on them: the gap between what the
 * company agreed matters and what anyone is doing. Matches on title words.
 */
export function unworkedPriorities(ctx: SharedContext, tasks: { title: string; status: string; origin?: string }[], top = 3): SharedContext["priorities"] {
  const STOP = new Set(["the", "a", "an", "and", "or", "to", "of", "for", "on", "in", "with", "then", "from", "by", "at", "is", "be", "phase", "0", "1", "2", "3"]);
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
  const open = tasks.filter((t) => t.status !== "done" && t.status !== "dropped");
  return ctx.priorities.slice(0, top).filter((p) => {
    if (open.some((t) => t.origin?.endsWith(`.${p.id}`))) return false;
    const pw = words(p.title);
    return !open.some((t) => [...words(t.title)].filter((w) => pw.has(w)).length >= Math.min(3, Math.max(2, Math.ceil(pw.size / 3))));
  });
}
