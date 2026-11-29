import { fromOpenRouter, OPENROUTER_AGENT_MODEL, OPENROUTER_CHAT, toOpenRouter } from "@archymedes/engine/agent/openrouter";
import { AGENT_TOOLS, AgentRequestError, systemPromptFor, validateLang, validateMessages } from "@archymedes/engine/agent/protocol";

/**
 * POST /api/agent: one model step for the OS agent. The browser runs the loop and the tools against its own
 * workspace; this endpoint only holds the key, fixes the system prompt, model and tools, and enforces quotas.
 * It never sees the workspace except through the tool results the browser chose to send.
 */

export interface AgentEnv {
  PUBLIC_ORIGIN: string;
  OS_AGENT_OPENROUTER_KEY?: string;
  /** Model steps per visitor (IP) per day, and for everyone per day. */
  AGENT_DAILY_PER_IP?: string;
  AGENT_DAILY_SIGNED_IN?: string;
  AGENT_DAILY_TOTAL?: string;
}

export interface Quota {
  take(ip: string, perIp: number, total: number, perMinute?: number): Promise<{ ok: boolean; reason?: "visitor" | "total" | "burst" }>;
}

type DoFetch = (url: string, init: RequestInit) => Promise<Response>;

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const fail = (status: number, code: string, message: string) => reply({ error: { code, message } }, status);

export const agentEnabled = (env: AgentEnv) => Boolean(env.OS_AGENT_OPENROUTER_KEY);

export async function agentStep(req: Request, env: AgentEnv, quota: Quota, doFetch: DoFetch = (u, i) => fetch(u, i), signedIn = false): Promise<Response> {
  if (!agentEnabled(env)) return fail(501, "agent_off", "The agent is not switched on for this deployment.");
  // Only the app's own pages: browsers always send Origin on POST, and our header cannot be sent cross-site without a preflight we never answer.
  if (req.headers.get("Origin") !== env.PUBLIC_ORIGIN || req.headers.get("X-Archymedes") !== "1") return fail(403, "csrf", "Cross-site request refused.");
  const raw = await req.text();
  if (raw.length > 650_000) return fail(413, "too_large", "Conversation too long: start a new one.");
  let messages, lang;
  try {
    const body = JSON.parse(raw) as { messages?: unknown; lang?: unknown };
    messages = validateMessages(body.messages);
    // The person's language picks one fixed line from the server's table; the client never writes prompt text.
    lang = validateLang(body.lang);
  } catch (e) {
    return fail(400, "bad_request", e instanceof AgentRequestError ? e.message : "Send JSON: {\"messages\": [...], \"lang\": \"en\"}.");
  }
  const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
  // Signed-in people get a working day's allowance; anonymous visitors a trial. Bursts are capped either way.
  const perDay = signedIn ? Number(env.AGENT_DAILY_SIGNED_IN) || 400 : Number(env.AGENT_DAILY_PER_IP) || 60;
  const q = await quota.take(signedIn ? `user:${ip}` : ip, perDay, Number(env.AGENT_DAILY_TOTAL) || 3000, 20);
  if (!q.ok)
    return fail(429, "limited", q.reason === "burst" ? "That is a lot of steps in a minute. Give it a moment." : q.reason === "visitor" ? (signedIn ? "You have used today's agent steps. It resets tomorrow." : "You have used today's trial steps. Sign in for more; it resets tomorrow.") : "The agent has reached today's limit. It resets tomorrow.");

  const { messages: orMessages, tools } = toOpenRouter(systemPromptFor(lang), messages, AGENT_TOOLS);
  let res: Response;
  try {
    res = await doFetch(OPENROUTER_CHAT, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.OS_AGENT_OPENROUTER_KEY}`, "Content-Type": "application/json", "HTTP-Referer": env.PUBLIC_ORIGIN, "X-Title": "Archymedes OS agent" },
      // Only providers that neither store nor train on the request (OpenRouter provider routing).
      body: JSON.stringify({ model: OPENROUTER_AGENT_MODEL, messages: orMessages, tools, tool_choice: "auto", max_tokens: 4096, reasoning: { effort: "low" }, provider: { data_collection: "deny" } }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    return fail(502, "unavailable", "The model did not answer. Try again.");
  }
  const body = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) return fail(502, "key_refused", "The model provider refused the agent's key.");
  if (res.status === 402) return fail(502, "no_credit", "The agent's model account is out of credit.");
  if (res.status === 429) return fail(429, "limited", "The model is busy. Try again in a minute.");
  if (!res.ok || !body) return fail(502, "unavailable", `The model answered ${res.status}.`);
  try {
    const step = fromOpenRouter(body);
    return reply({ content: step.content, stop_reason: step.stop_reason, usage: step.usage });
  } catch (e) {
    return fail(502, "unavailable", e instanceof Error ? e.message : "The model sent no answer.");
  }
}

/** Daily counters per visitor and in total, in one SQLite Durable Object. */
export class QuotaCore implements Quota {
  constructor(
    private readonly sql: { exec(q: string, ...p: (string | number)[]): { toArray(): Record<string, unknown>[] } },
    private readonly day: () => string = () => new Date().toISOString().slice(0, 10),
    private readonly minute: () => string = () => new Date().toISOString().slice(0, 16),
  ) {
    sql.exec("CREATE TABLE IF NOT EXISTS steps (day TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who))");
  }
  async take(ip: string, perIp: number, total: number, perMinute = Infinity) {
    const d = this.day();
    const minute = `m:${ip}:${this.minute()}`;
    const get = (who: string) => Number(this.sql.exec("SELECT n FROM steps WHERE day = ? AND who = ?", d, who).toArray()[0]?.n ?? 0);
    if (get("*") >= total) return { ok: false, reason: "total" as const };
    if (get(ip) >= perIp) return { ok: false, reason: "visitor" as const };
    if (get(minute) >= perMinute) return { ok: false, reason: "burst" as const };
    for (const who of [ip, "*", minute]) this.sql.exec("INSERT INTO steps (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1", d, who);
    // Old days and past minutes are not kept.
    this.sql.exec("DELETE FROM steps WHERE day < ? OR (who LIKE 'm:%' AND who NOT LIKE ?)", d, `m:%:${this.minute()}`);
    return { ok: true };
  }
}
