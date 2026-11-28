// The shared core every route module builds on: errors, validators, lanes, request context.
import type { EntRequest, EntResponse, Member, Role, Tenant } from "./api-types";
import type { AlternativeInput, ImportMapping, MetricCalc, MetricFilter, ScenarioInput } from "./types";

/** An HTTP-shaped failure. Bodies never carry credentials or provider error text. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const bad = (message: string) => new ApiError(400, "invalid_payload", message);
export const forbidden = (message: string, code = "forbidden") => new ApiError(403, code, message);
export const notFound = () => new ApiError(404, "not_found", "No such resource in this workspace.");

// ---- payload guards -------------------------------------------------------

export type Body = Record<string, unknown>;
export const asObj = (v: unknown, name = "body"): Body => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw bad(`${name} must be an object`);
  return v as Body;
};
export const str = (b: Body, k: string, max = 2000, optional = false): string => {
  const v = b[k];
  if (v === undefined && optional) return "";
  if (typeof v !== "string" || v.length > max) throw bad(`${k} must be a string up to ${max} characters`);
  return v;
};
export const num = (b: Body, k: string, min = -Number.MAX_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number => {
  const v = b[k];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw bad(`${k} must be a number from ${min} to ${max}`);
  return v;
};
export const int = (b: Body, k: string, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  const v = num(b, k, min, max);
  if (!Number.isInteger(v)) throw bad(`${k} must be an integer`);
  return v;
};
export const oneOf = <T extends string>(b: Body, k: string, options: readonly T[]): T => {
  const v = b[k];
  if (typeof v !== "string" || !options.includes(v as T)) throw bad(`${k} must be one of ${options.join(", ")}`);
  return v as T;
};
export const isoDate = (b: Body, k: string): string => {
  const v = str(b, k, 40);
  if (Number.isNaN(Date.parse(v))) throw bad(`${k} must be an ISO date`);
  return new Date(Date.parse(v)).toISOString();
};
export const intArray = (b: Body, k: string, maxLen = 100_000): number[] => {
  const v = b[k];
  if (!Array.isArray(v) || v.length === 0 || v.length > maxLen || !v.every((x) => Number.isSafeInteger(x))) throw bad(`${k} must be a non-empty array of integer minor units`);
  return v as number[];
};

export function parseAlternatives(v: unknown): AlternativeInput[] {
  if (!Array.isArray(v) || v.length < 2 || v.length > 8) throw bad("alternatives must list the baseline and 1–7 candidates");
  const ids = new Set<string>();
  return v.map((raw, i) => {
    const a = asObj(raw, `alternatives[${i}]`);
    const id = str(a, "id", 80);
    if (!/^[\w-]+$/.test(id) || ids.has(id)) throw bad(`alternatives[${i}].id must be unique and simple`);
    ids.add(id);
    if (!Array.isArray(a.scenarios) || a.scenarios.length < 1 || a.scenarios.length > 6) throw bad(`alternatives[${i}].scenarios must have 1–6 entries`);
    const scenarios: ScenarioInput[] = a.scenarios.map((rs, j) => {
      const s = asObj(rs, `scenarios[${j}]`);
      const nullableNum = (k: string) => (s[k] === null || s[k] === undefined ? null : num(s, k));
      return {
        key: str(s, "key", 40),
        label: str(s, "label", 80),
        probability: nullableNum("probability"),
        revenueMinor: nullableNum("revenueMinor"),
        contributionBeforeCostMinor: nullableNum("contributionBeforeCostMinor"),
        actionCostMinor: nullableNum("actionCostMinor"),
        metricAtDeadline: nullableNum("metricAtDeadline"),
      };
    });
    const assumptions = Array.isArray(a.assumptions)
      ? a.assumptions.slice(0, 20).map((rx) => {
          const x = asObj(rx, "assumption");
          const p = asObj(x.provenance, "provenance");
          return { key: str(x, "key", 60), label: str(x, "label", 120), value: str(x, "value", 200), provenance: { source: str(p, "source", 200), asOf: isoDate(p, "asOf"), origin: oneOf(p, "origin", ["observed", "estimated", "unknown"] as const) } };
        })
      : [];
    const moat = a.moat ? asObj(a.moat, "moat") : null;
    return {
      id,
      name: str(a, "name", 120),
      isBaseline: a.isBaseline === true,
      hypothesis: str(a, "hypothesis", 500, true),
      spendMinor: int(a, "spendMinor", 0),
      timeToEffectDays: int(a, "timeToEffectDays", 0, 3650),
      overlapKey: a.overlapKey === undefined ? undefined : str(a, "overlapKey", 60),
      assumptions,
      moat: moat ? { mechanism: str(moat, "mechanism", 200), pCreatedRetained: num(moat, "pCreatedRetained", 0, 1), conditionalValueMinor: int(moat, "conditionalValueMinor", 0), horizonMonths: int(moat, "horizonMonths", 1, 240) } : undefined,
      scenarios,
    };
  });
}

export function parseFilters(v: unknown, name: string): MetricFilter[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 10) throw bad(`${name} must be a list of up to 10 filters`);
  return v.map((f, i) => {
    const o = asObj(f, `${name}[${i}]`);
    return { field: str(o, "field", 60), equals: str(o, "equals", 200) };
  });
}

export function parsePart(v: unknown, name: string): { kind: "sum" | "count"; field?: string; filters: MetricFilter[] } {
  const o = asObj(v, name);
  const kind = oneOf(o, "kind", ["sum", "count"] as const);
  return { kind, ...(kind === "sum" ? { field: o.field === undefined ? "amount" : str(o, "field", 60) } : {}), filters: parseFilters(o.filters, `${name}.filters`) };
}

export function parseMapping(v: unknown): ImportMapping {
  const m = asObj(v, "mapping");
  const extra = m.extra ? asObj(m.extra, "mapping.extra") : {};
  return {
    externalId: str(m, "externalId", 120),
    occurredAt: str(m, "occurredAt", 120),
    amount: str(m, "amount", 120),
    currency: m.currency === undefined || m.currency === "" ? undefined : str(m, "currency", 120),
    defaultCurrency: str(m, "defaultCurrency", 3),
    extra: Object.fromEntries(Object.entries(extra).filter(([k, val]) => /^\w{1,40}$/.test(k) && typeof val === "string")) as Record<string, string>,
  };
}

export function parseCalc(v: unknown): MetricCalc {
  const o = asObj(v, "calc");
  const kind = oneOf(o, "kind", ["sum", "count", "ratio"] as const);
  if (kind === "ratio") return { kind, numerator: parsePart(o.numerator, "calc.numerator"), denominator: parsePart(o.denominator, "calc.denominator") };
  if (kind === "sum") return { kind, field: o.field === undefined ? "amount" : str(o, "field", 60), filters: parseFilters(o.filters, "calc.filters") };
  return { kind, filters: parseFilters(o.filters, "calc.filters") };
}

export const MISSING_LABEL: Record<string, string> = { owner: "an owner", source: "a data source", baselinePeriod: "a baseline period", deadline: "a target date", target: "a target" };

// ---- authorization lanes ---------------------------------------------------

export type Lane = "read" | "configure" | "decide" | "approve" | "evidence" | "review" | "audit" | "task";
export const LANES: Record<Lane, readonly Role[]> = {
  read: ["admin", "executive", "lead", "operator", "finance", "auditor"],
  configure: ["admin"],
  decide: ["lead", "executive", "admin"],
  approve: ["executive", "finance"],
  evidence: ["operator", "lead", "admin"],
  review: ["finance", "executive"],
  audit: ["auditor", "admin", "finance"],
  task: ["admin", "executive", "lead", "operator", "finance"],
};

export interface Ctx {
  actor: Member;
  tenant: Tenant;
  correlationId: string;
}

export type Handler = (ctx: Ctx, p: Record<string, string>, req: EntRequest, query: URLSearchParams) => EntResponse | Promise<EntResponse>;

export const ok = <T>(body: T, status = 200): EntResponse<T> => ({ status, body });
export const DAY = 86_400_000;
/** How many recent idempotent responses are kept for replay. */
export const IDEMPOTENCY_KEEP = 500;
/** A committed import answers with counts and a sample, not every row it stored. */
export const IMPORT_SAMPLE = 20;
export const EVALUATION_TTL_DAYS = 14;
export const MAX_ATTEMPTS = 5;
