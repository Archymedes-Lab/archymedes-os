/**
 * The live Orion service (https://oriondelphi.xyz), called the way Orion's own web app calls it: through the public
 * same-origin proxy at /api/orion/*, so every AI call is the deployed one (Jev first, then Orion's model router).
 * The deterministic engine still runs here, on the vendored copy, exactly as the deployed client does: the server
 * judges, the engine decides.
 *
 * Signing in: Orion meters guests (a few scored decisions a day per visitor). A service signs in with an Orion
 * account (email + password); the session cookie is kept in memory and refreshed once on `signed_out`.
 */

/** The one fetch shape the clients use (runtime-neutral: Workers, Bun, Node, browsers). */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Stakes = "tiny" | "normal" | "significant" | "major";
export type Safety = "normal" | "financial-high-stakes" | "health-high-stakes" | "legal-high-stakes" | "crisis" | "dangerous";
export type Provenance = "USER_STATED" | "MODEL_INFERRED" | "MODEL_ASSUMED" | "USER_CONFIRMED";

export interface FactorScore { optionId: string; factorId: string; value: number; probabilityConfidence: number }
export interface AiTrace { provider: string; model: string }

export interface ScoreFactorsRequest {
  context: string;
  stakes?: Stakes;
  options: { id: string; label: string }[];
  factors: { id: string; label: string }[];
}

/** The decision model Orion's explain and aftermath endpoints take (src/ai/contracts.ts ModelShape upstream). */
export interface OrionModel {
  options: {
    id: string;
    label: string;
    reversibility: number;
    outcomes: { id: string; label: string; probability: number; probabilityConfidence: number; factors: { factorId: string; value: number }[] }[];
  }[];
  factors: { id: string; label: string; weight: number; provenance?: Provenance }[];
  safety: Safety;
}

export interface AftermathRequest extends OrionModel {
  title: string;
  optionId: string;
  mode: "playful" | "everyday" | "serious";
  stakes: Stakes;
}
export interface AftermathStep { likely: string; goodTurn: string; hardTurn: string }

export interface PrioritizeRequest { context: string; options: { id: string; label: string }[] }
export interface TaskScoreRequest {
  tasks: { id: string; title: string; notes?: string; due?: string | null }[];
  goals: { id: string; title: string }[];
  today: string;
}

export type OrionErrorCode = "signed_out" | "guest_limit" | "invalid" | "support_path" | "rate_limited" | "unavailable";
export class OrionError extends Error {
  constructor(
    readonly code: OrionErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const ORION_LIVE = "https://oriondelphi.xyz/api/orion";

/** The languages Orion answers in (its src/i18n Locale). Others are sent as English rather than guessed. */
export const ORION_LANGS = ["en", "ko", "ja", "zh", "de", "fr", "es"] as const;
export type OrionLang = (typeof ORION_LANGS)[number];
/** The X-Orion-Lang for an OS locale code ("fr", "pt-BR", "ms"): Orion's own code when it speaks it, else "en". */
export function orionLang(locale: string | null | undefined): OrionLang {
  const base = (locale ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return (ORION_LANGS as readonly string[]).includes(base) ? (base as OrionLang) : "en";
}

export interface OrionLiveOptions {
  base?: string;
  fetch?: Fetch;
  /** An Orion account for unmetered use. Without one, calls run as a guest. */
  account?: { email: string; password: string };
  /** The person's OS locale; sent as X-Orion-Lang only when Orion supports it, otherwise English. */
  lang?: string;
  timeoutMs?: number;
  /** Retries on 429/503, honouring Retry-After (capped). */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const LIMITS = { context: 12_000, optionLabel: 80, factorLabel: 40, title: 120 } as const;

/** Orion's contract limits, checked here so a bad request fails with a clear message instead of a 400. */
export function checkScoreRequest(r: ScoreFactorsRequest): string[] {
  const bad: string[] = [];
  if (!r.context.trim() || r.context.length > LIMITS.context) bad.push(`context must be 1-${LIMITS.context} characters`);
  if (r.options.length < 2 || r.options.length > 4) bad.push("Orion scores 2-4 options per call");
  if (r.factors.length < 1 || r.factors.length > 8) bad.push("Orion scores 1-8 factors per call");
  for (const o of r.options) if (!o.label.trim() || o.label.length > LIMITS.optionLabel) bad.push(`option label too long (max ${LIMITS.optionLabel}): ${o.id}`);
  for (const f of r.factors) if (!f.label.trim() || f.label.length > LIMITS.factorLabel) bad.push(`factor label too long (max ${LIMITS.factorLabel}): ${f.id}`);
  const ids = (xs: { id: string }[]) => new Set(xs.map((x) => x.id)).size === xs.length;
  if (!ids(r.options) || !ids(r.factors)) bad.push("duplicate ids");
  return bad;
}

export class OrionLive {
  private readonly base: string;
  private readonly doFetch: Fetch;
  private cookie: string | null = null;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: OrionLiveOptions = {}) {
    this.base = (opts.base ?? ORION_LIVE).replace(/\/$/, "");
    this.doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get signedIn(): boolean {
    return this.cookie !== null;
  }

  async health(): Promise<{ ok: boolean; jev: boolean; aiConfigured: boolean }> {
    const r = await this.doFetch(`${this.base}/health`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new OrionError("unavailable", r.status, "Orion health check failed");
    return (await r.json()) as { ok: boolean; jev: boolean; aiConfigured: boolean };
  }

  /** Signs in with the configured account and keeps the session cookie. */
  async login(): Promise<void> {
    const a = this.opts.account;
    if (!a) throw new OrionError("signed_out", 401, "No Orion account configured: calls run as a guest.");
    const r = await this.doFetch(`${this.base}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Orion-Lang": orionLang(this.opts.lang) },
      body: JSON.stringify({ email: a.email, password: a.password }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new OrionError("signed_out", r.status, "Orion sign-in failed: check the account email and password.");
    const cookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") ?? ""];
    const pairs = cookies.map((c) => c.split(";")[0].trim()).filter((c) => c.includes("=") && !c.endsWith("="));
    if (!pairs.length) throw new OrionError("signed_out", r.status, "Orion sign-in returned no session.");
    this.cookie = pairs.join("; ");
  }

  scoreFactors(req: ScoreFactorsRequest): Promise<{ scores: FactorScore[]; ai?: AiTrace }> {
    const bad = checkScoreRequest(req);
    if (bad.length) return Promise.reject(new OrionError("invalid", 400, bad.join("; ")));
    return this.post("decision/score-factors", { stakes: "normal", ...req });
  }

  /** Orion recomputes the aftermath itself from the model and asks AI only for the wording. */
  /** `steps: null` with `fallback: true` means Orion's AI wording was unavailable; callers word it locally. */
  aftermath(req: AftermathRequest): Promise<{ steps: AftermathStep[] | null; ai?: AiTrace; fallback?: boolean; fallbackReason?: string } | null> {
    if (req.title.length > LIMITS.title) req = { ...req, title: req.title.slice(0, LIMITS.title) };
    return this.post("decision/aftermath", req);
  }

  explain(model: OrionModel): Promise<{ explanation: unknown; fallback?: boolean }> {
    return this.post("decision/explain", model);
  }

  prioritize(req: PrioritizeRequest): Promise<unknown> {
    return this.post("decision/prioritize", req);
  }

  scoreTasks(req: TaskScoreRequest): Promise<unknown> {
    return this.post("tasks/score", req);
  }

  private async post<T>(path: string, body: unknown, attempt = 0, relogged = false): Promise<T> {
    if (!this.cookie && this.opts.account && !relogged) await this.login();
    const headers: Record<string, string> = { "Content-Type": "application/json", "X-Orion-Lang": orionLang(this.opts.lang) };
    if (this.cookie) headers.Cookie = this.cookie;
    let r: Response;
    try {
      r = await this.doFetch(`${this.base}/${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(this.opts.timeoutMs ?? 90_000) });
    } catch {
      if (attempt < (this.opts.retries ?? 2)) {
        await this.sleep(2_000 * (attempt + 1));
        return this.post(path, body, attempt + 1, relogged);
      }
      throw new OrionError("unavailable", 0, "Orion could not be reached.");
    }
    const data = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
    if (r.ok) return data as T;
    if (r.status === 401 && data.code === "signed_out" && this.opts.account && !relogged) {
      this.cookie = null;
      await this.login();
      return this.post(path, body, attempt, true);
    }
    if ((r.status === 429 || r.status === 503) && attempt < (this.opts.retries ?? 2)) {
      const wait = Math.min(30, Number(r.headers.get("retry-after")) || 3 * (attempt + 1));
      await this.sleep(wait * 1000);
      return this.post(path, body, attempt + 1, relogged);
    }
    const message = data.error ?? `Orion answered ${r.status}`;
    if (r.status === 401) throw new OrionError(this.cookie ? "signed_out" : "guest_limit", 401, message);
    if (r.status === 422) throw new OrionError("support_path", 422, message);
    if (r.status === 429) throw new OrionError("rate_limited", 429, message);
    if (r.status === 400) throw new OrionError("invalid", 400, message);
    throw new OrionError("unavailable", r.status, message);
  }
}
