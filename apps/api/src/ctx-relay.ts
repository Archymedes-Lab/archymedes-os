import { CTX_URL, fetchProjectContext, SharedContextError } from "@archymedes/engine/shared-context";

/**
 * Relay for the browser edition, whose engine runs in the page: ctx-engine answers
 * no CORS preflight, so the page cannot call it directly. Forwards the caller's own
 * ctx key to one fixed upstream, for the one read-only tool. Holds no secret,
 * stores and logs nothing, and only answers same-origin requests from the app.
 */
/** Best-effort per-isolate limit: enough to stop key probing through this site, not a substitute for ctx-engine's own. */
const WINDOW_MS = 60_000;
export const RELAY_LIMIT = 30;
const hits = new Map<string, number[]>();
function limited(ip: string, now: number): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5_000) for (const [k, v] of hits) if (now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
  return recent.length > RELAY_LIMIT;
}

export async function ctxRelay(req: Request, env: { PUBLIC_ORIGIN: string; CTX_URL?: string }, doFetch: typeof fetch = fetch, now = Date.now()): Promise<Response> {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const fail = (status: number, message: string, code: string) => reply({ error: { code, message } }, status);
  const origin = req.headers.get("Origin");
  // Browsers always send Origin on a POST: requiring it (and our header) keeps this to the app's own pages.
  if (origin !== env.PUBLIC_ORIGIN || req.headers.get("X-Archymedes") !== "1") return fail(403, "Cross-site request refused.", "csrf");
  if (limited(req.headers.get("CF-Connecting-IP") ?? "unknown", now)) return fail(429, "Too many requests. Try again in a minute.", "rate_limited");
  const raw = await req.text();
  if (raw.length > 2_000) return fail(413, "Request too large.", "too_large");
  let project = "";
  try {
    const b = JSON.parse(raw) as { project?: unknown };
    project = typeof b.project === "string" ? b.project : "";
  } catch {
    return fail(400, "Send JSON: {\"project\": \"…\"}.", "bad_request");
  }
  const key = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  try {
    const context = await fetchProjectContext((u, i) => doFetch(u, i), key, project, env.CTX_URL ?? CTX_URL, "archymedes-os-web");
    return reply({ context });
  } catch (e) {
    if (e instanceof SharedContextError) return fail(e.code === "unauthorized" ? 403 : e.code === "not_found" ? 404 : e.code === "invalid" ? 400 : 502, e.message, `ctx_${e.code}`);
    return fail(502, "The shared context service could not be reached.", "ctx_unreachable");
  }
}
