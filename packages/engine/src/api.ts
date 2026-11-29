import type { Decision, SharedContextLink, TaskNoteView, TaskNotesResponse, DecisionSummary, EnterpriseState, EntRequest, EntResponse, Evaluation, KpiCard, MetricDefinition, Objective, Outcome, OutcomeRow, Lesson, Revisit, Task, WorkLink, WorkView } from "./api-types";
import { previewImport } from "./csv-import";
import { diagnoseOutcome, trackRecord } from "./aftermath";
import type { Diagnosis, TrackRecord } from "./aftermath";
import { evaluate } from "./evaluator";
import { linearFit, normalCdf, projectPeriod } from "./forecast";
import { computeMetric, freshness, rowTime } from "./metrics";
import { moatPotentialMinor } from "./moat";
import { isOpenTask, taskCalibration } from "./compass";
import { effortCalibration, FOCUS_SESSION_MIN, timerState } from "./timer";
import type { RankedTask } from "./compass";
import { contextSuggestions } from "./context";
import type { IntakeScope } from "./intake";
import type { VaultProvider } from "./vault";
import { parseSharedContext, SharedContextError, unworkedPriorities } from "./shared-context";
import type { SharedContext } from "./shared-context";
import type { DirectiveInput, Recommendation } from "./directive";
import { goalWinProbability, loopStrength } from "./winning";
import type { LoopCounts, LoopStrength } from "./winning";
import { BuiltInCompass, nextTaskKey } from "./compass-adapter";
import { BUSINESS_TEMPLATES, objectiveReadiness } from "./templates";
import type { DecisionState, ImportMapping } from "./types";
import { canTransition } from "./workflow";
import type { CompassAdapter } from "./compass-adapter";
import { canonicalJson, currentProfile, sha256 } from "./snapshot";
import { ApiError, Ctx, DAY, Handler, IDEMPOTENCY_KEEP, IMPORT_SAMPLE, LANES, Lane, MAX_ATTEMPTS, MISSING_LABEL, forbidden, notFound } from "./kernel";
import { registerWorkspace } from "./routes/workspace";
import { registerGoals } from "./routes/goals";
import { registerImports } from "./routes/imports";
import { registerDecisions } from "./routes/decisions";
import { registerWork } from "./routes/work";
import { registerOutcomes } from "./routes/outcomes";
import { registerMoats } from "./routes/moats";
import { registerTasks } from "./routes/tasks";
import { registerDirective } from "./routes/directive";
import { registerSharedContext } from "./routes/shared-context";
import { registerAi } from "./routes/ai";
import { registerSources } from "./routes/sources";
import { registerGovernance } from "./routes/governance";
export { ApiError, IDEMPOTENCY_KEEP } from "./kernel";
export interface EnterpriseOptions {
  now: () => string;
  /** Defaults to Compass built into the workspace store. */
  compass?: CompassAdapter;
  /** Seals context notes per workspace. Without it, notes cannot be added. */
  vault?: VaultProvider;
  /** HTTP for model calls (OpenRouter); the host provides it, the engine never reaches the network itself. */
  http?: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>;
  /** Sent to OpenRouter as the calling site. */
  publicOrigin?: string;
  /** Reads ctx-engine shared context (network lives in the host, not the engine). */
  contextFetch?: (key: string, project: string) => Promise<unknown>;
}

export class EnterpriseApi {
  private readonly routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
  private counter = 0;

  readonly compass: CompassAdapter;

  constructor(
    readonly state: EnterpriseState,
    readonly opts: EnterpriseOptions,
  ) {
    this.state.tasks ??= [];
    this.state.directives ??= [];
    this.state.sharedContext ??= [];
    this.state.aiConfig ??= [];
    this.state.aiUsage ??= [];
    this.state.sources ??= [];
    this.state.documents ??= [];
    this.compass = opts.compass ?? new BuiltInCompass(() => this.state, opts.now);
    this.register();
  }

  snapshot(): EnterpriseState {
    return this.state;
  }

  // ---- entry point ----

  async handle(actorId: string, req: EntRequest): Promise<EntResponse> {
    // A GET never changes the state, so derived values can be reused within it.
    this.kpiMemo = req.method === "GET" ? new Map() : null;
    this.rowsMemo = req.method === "GET" ? new Map() : null;
    try {
      const [rawPath, rawQuery = ""] = req.path.split("?");
      const m = /^\/v1\/workspaces\/([\w-]+)(\/.*)$/.exec(rawPath);
      if (!m) throw notFound();
      const tenant = this.state.tenants.find((t) => t.workspaceId === m[1]);
      const actor = tenant && this.state.members.find((x) => x.id === actorId && x.tenantId === tenant.id);
      // Not a member and nonexistent are indistinguishable.
      if (!tenant || !actor) throw notFound();
      const route = this.routes.find((r) => r.method === req.method && r.pattern.test(m[2]));
      if (!route) throw notFound();
      const values = route.pattern.exec(m[2])!.slice(1);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(values[i])]));
      const ctx: Ctx = { actor, tenant, correlationId: this.id("cor") };

      if (req.method !== "GET" && req.idempotencyKey) {
        const scope = `${tenant.id}:${actor.id}:${req.idempotencyKey}`;
        // Salted with the scope (which holds the random key), so the hash of a short note cannot be guessed back.
        const bodyHash = sha256(canonicalJson({ s: scope, m: req.method, p: rawPath, b: req.body ?? null, r: req.ifRevision ?? null }));
        // Encrypted context must not sit decrypted in the replay cache.
        const sensitive = /\/notes$|\/shared-context|\/ai(\/|$)/.test(rawPath);
        const prior = this.state.idempotency.find((x) => x.scope === scope);
        if (prior) {
          if (prior.bodyHash !== bodyHash) throw new ApiError(409, "idempotency_conflict", "This idempotency key was used with a different request.");
          return structuredClone(prior.response);
        }
        const res = structuredClone(await route.handler(ctx, params, req, new URLSearchParams(rawQuery)));
        if (res.status < 500) {
          this.state.idempotency.push({ scope, bodyHash, response: sensitive ? { status: res.status, body: { notes: [], suggestions: [], replayed: true } } : structuredClone(res) });
          // Keys only guard against retries seconds apart; keeping every response forever made each save slower.
          if (this.state.idempotency.length > IDEMPOTENCY_KEEP) this.state.idempotency.splice(0, this.state.idempotency.length - IDEMPOTENCY_KEEP);
        }
        return res;
      }
      // Responses are copies, as over HTTP: callers never hold live state.
      return structuredClone(await route.handler(ctx, params, req, new URLSearchParams(rawQuery)));
    } catch (e) {
      if (e instanceof ApiError) return { status: e.status, body: { error: { code: e.code, message: e.message } } };
      return { status: 500, body: { error: { code: "internal", message: "Unexpected error." } } };
    }
  }

  // ---- workers ----

  /** Runs queued evaluation jobs (the evaluation worker). */
  async runJobs(): Promise<number> {
    let ran = 0;
    for (const job of this.state.jobs.filter((j) => j.state === "queued")) {
      job.state = "done";
      const ev = this.state.evaluations.find((e) => e.id === job.evaluationId && e.tenantId === job.tenantId);
      if (!ev || ev.status !== "queued") continue;
      const result = evaluate(ev.snapshot);
      ev.result = result;
      ev.status = result.status;
      ev.completedAt = this.opts.now();
      ran++;
      const d = this.state.decisions.find((x) => x.id === ev.decisionId && x.tenantId === ev.tenantId)!;
      if (d.revision !== ev.decisionRevision) continue; // superseded while queued
      if (d.state === "Draft") this.move(d, "Evaluated", "system");
      if (result.status === "needs_evidence" && d.state === "Evaluated") this.move(d, "NeedsEvidence", "system", "Evaluator needs evidence");
      this.emit("decision.evaluated", d.tenantId, d.id, d.revision, `cor-job-${job.id}`);
      this.audit(d.tenantId, "system", "decision.evaluated", `evaluation/${ev.id}`, d.revision, d.revision, `cor-job-${job.id}`, result.status);
    }
    return ran;
  }

  /** Delivers approved work to Compass: reconcile by action ID before every create. */
  async drainOutbox(): Promise<void> {
    const now = Date.parse(this.opts.now());
    for (const action of this.state.outbox.filter((a) => a.state === "pending" && Date.parse(a.nextAttemptAt) <= now)) {
      const d = this.state.decisions.find((x) => x.id === action.decisionId && x.tenantId === action.tenantId)!;
      const work = this.state.work.find((w) => w.id === action.workId && w.tenantId === action.tenantId)!;
      const approvalsActive = action.approvalIds.every((id) => this.state.approvals.find((a) => a.id === id)?.active);
      if (d.revision !== action.decisionRevision || !approvalsActive || d.state !== "Approved") {
        action.state = "cancelled_stale";
        work.state = "cancelled";
        work.blockedReason = "Approval no longer matches the decision revision.";
        this.audit(action.tenantId, "system", "work.cancelled_stale", `work/${work.id}`, action.decisionRevision, d.revision, action.actionId, null);
        continue;
      }
      const tenant = this.state.tenants.find((t) => t.id === action.tenantId)!;
      const ws = tenant.compassWorkspace ?? tenant.workspaceId;
      action.attempts++;
      work.attempts = action.attempts;
      try {
        const task =
          (await this.compass.findTaskByActionId(ws, action.actionId)) ??
          (await this.compass.createTask(ws, { projectId: work.compassProjectId, actionId: action.actionId, title: work.title, doneWhen: work.doneWhen, assignee: work.assigneeId, decisionId: d.id, goalId: d.objectiveId, workId: work.id, dueAt: new Date(now + d.horizonDays * DAY).toISOString() }));
        action.state = "done";
        action.lastError = null;
        work.compassTaskId = task.id;
        work.state = "linked";
        work.lastError = null;
        work.updatedAt = this.opts.now();
        this.move(d, "Executing", "system", `Compass ${task.id}`);
        this.emit("work.linked", d.tenantId, work.id, d.revision, action.actionId);
        this.audit(d.tenantId, "system", "work.linked", `work/${work.id}`, d.revision, d.revision, action.actionId, task.id);
      } catch (e) {
        action.lastError = e instanceof Error ? e.message : "sync failed";
        work.lastError = action.lastError;
        if (action.attempts >= MAX_ATTEMPTS) {
          action.state = "dead";
          work.state = "sync_failed";
        } else {
          action.nextAttemptAt = new Date(now + 30_000 * 2 ** (action.attempts - 1)).toISOString();
          work.state = "sync_pending";
        }
      }
    }
  }

  // ---- helpers ----

  id(prefix: string): string {
    this.counter++;
    return `${prefix}-${Date.parse(this.opts.now()).toString(36)}-${(this.state.seq + this.counter).toString(36)}`;
  }

  need(ctx: Ctx, lane: Lane): void {
    if (!LANES[lane].includes(ctx.actor.role)) throw forbidden(`Your role (${ctx.actor.role}) cannot ${lane}.`);
  }

  audit(tenantId: string, actorId: string, action: string, resource: string, before: number | null, after: number | null, correlationId: string, detail: string | null): void {
    this.state.audit.push({ id: this.id("aud"), tenantId, seq: ++this.state.seq, actorId, action, resource, beforeRevision: before, afterRevision: after, correlationId, at: this.opts.now(), detail });
  }

  emit(type: string, tenantId: string, aggregateId: string, aggregateVersion: number, correlationId: string): void {
    this.state.events.push({ eventId: this.id("evt"), type, tenantId, timestamp: this.opts.now(), aggregateId, aggregateVersion, schemaVersion: 1, correlationId });
  }

  move(d: Decision, to: DecisionState, actorId: string, note?: string): void {
    if (d.state === to) return;
    if (!canTransition(d.state, to)) throw new ApiError(409, "invalid_transition", `A decision cannot go from ${d.state} to ${to}.`);
    d.state = to;
    d.updatedAt = this.opts.now();
    d.history.push({ state: to, at: d.updatedAt, actorId, revision: d.revision, note });
  }

  scoped<T extends { tenantId: string; id: string }>(list: T[], ctx: Ctx, id: string): T {
    const found = list.find((x) => x.id === id && x.tenantId === ctx.tenant.id);
    if (!found) throw notFound();
    return found;
  }

  checkRevision(req: EntRequest, d: Decision): void {
    if (req.ifRevision === undefined) throw new ApiError(428, "revision_required", "Send ifRevision with this change.");
    if (req.ifRevision !== d.revision) throw new ApiError(412, "stale_revision", `Decision is at revision ${d.revision}, not ${req.ifRevision}.`);
  }

  memberName(id: string | null): string {
    return this.state.members.find((m) => m.id === id)?.name ?? "—";
  }

  rowsMemo: Map<string, EnterpriseState["rows"]> | null = null;

  tenantRows(tenantId: string) {
    const memo = this.rowsMemo?.get(tenantId);
    if (memo) return memo;
    const rows = this.state.rows.filter((r) => r.tenantId === tenantId);
    this.rowsMemo?.set(tenantId, rows);
    return rows;
  }

  /** What a measured outcome says about the forecast that justified it. */
  diagnosis(o: Outcome): Diagnosis {
    const ev = this.state.evaluations.find((e) => e.id === o.evaluationId && e.tenantId === o.tenantId);
    const d = this.state.decisions.find((x) => x.id === o.decisionId && x.tenantId === o.tenantId);
    const chosen = ev?.result?.alternatives.find((a) => a.id === d?.chosenAlternativeId);
    const m = o.measurement;
    return diagnoseOutcome({
      measuredMinor: m.incrementalTotalMinor,
      predictedMinor: o.predicted.evRevenueMinor,
      scenarios: chosen?.scenarios ?? [],
      ci95Total: m.ci95 ? { lowMinor: m.ci95.lowMinor * m.treatedN, highMinor: m.ci95.highMinor * m.treatedN } : null,
      method: m.method,
    });
  }

  outcomeRow(o: Outcome): OutcomeRow {
    return { ...o, decisionTitle: this.state.decisions.find((d) => d.id === o.decisionId && d.tenantId === o.tenantId)?.title ?? "", diagnosis: this.diagnosis(o) };
  }

  /** The tenant's forecasting track record, optionally leaving one decision's own outcomes out. */
  record(tenantId: string, except?: string): TrackRecord {
    return trackRecord(this.state.outcomes.filter((o) => o.tenantId === tenantId && o.decisionId !== except));
  }

  lessons(d: Decision): Lesson[] {
    const sameGoal = new Set(this.state.decisions.filter((x) => x.tenantId === d.tenantId && x.objectiveId === d.objectiveId && x.id !== d.id).map((x) => x.id));
    return this.state.outcomes
      .filter((o) => o.tenantId === d.tenantId && sameGoal.has(o.decisionId) && o.status !== "pending_review" && o.reviewRationale)
      .sort((a, b) => (b.reviewedAt ?? b.createdAt).localeCompare(a.reviewedAt ?? a.createdAt))
      .slice(0, 5)
      .map((o) => {
        const g = this.diagnosis(o);
        return { decisionId: o.decisionId, title: this.state.decisions.find((x) => x.id === o.decisionId && x.tenantId === d.tenantId)?.title ?? "", lesson: o.reviewRationale!, next: o.next, status: o.status, realization: g.realization, headline: g.headline, at: o.reviewedAt ?? o.createdAt };
      });
  }

  /** Reviewed outcomes due for another look this week that nobody has followed up yet. */
  revisits(tenantId: string): Revisit[] {
    const today = this.opts.now().slice(0, 10);
    const horizon = new Date(Date.parse(this.opts.now()) + 7 * DAY).toISOString().slice(0, 10);
    const followed = new Set(this.state.decisions.filter((d) => d.tenantId === tenantId && d.followUpOf).map((d) => d.followUpOf));
    return this.state.outcomes
      .filter((o): o is Outcome & { next: "expand" | "revise"; revisitOn: string } => o.tenantId === tenantId && o.status !== "pending_review" && (o.next === "expand" || o.next === "revise") && !!o.revisitOn && o.revisitOn <= horizon && !followed.has(o.decisionId))
      .sort((a, b) => a.revisitOn.localeCompare(b.revisitOn))
      .map((o) => ({ outcomeId: o.id, decisionId: o.decisionId, title: this.state.decisions.find((d) => d.id === o.decisionId)?.title ?? "", lesson: o.reviewRationale ?? "", next: o.next, revisitOn: o.revisitOn, overdue: o.revisitOn < today }));
  }

  latestEvaluation(d: Decision): Evaluation | null {
    return this.state.evaluations.find((e) => e.id === d.latestEvaluationId && e.tenantId === d.tenantId) ?? null;
  }

  summary(d: Decision): DecisionSummary {
    const e = this.latestEvaluation(d);
    const rec = e?.result?.alternatives.find((a) => a.id === (d.chosenAlternativeId ?? e.result!.recommendationId));
    const objective = this.state.objectives.find((o) => o.id === d.objectiveId)!;
    const why: Partial<Record<DecisionState, string>> = {
      Draft: "Draft — evaluate alternatives in Orion",
      Evaluated: "Evaluated — choose an alternative",
      NeedsEvidence: "Orion needs evidence before ranking",
      AwaitingApproval: "Waiting for an approver",
      Approved: "Approved — Compass work syncing",
      Executing: "Work in progress",
      DeliveryReview: "Delivery evidence awaits review",
      Measuring: "Outcome being measured",
    };
    return {
      id: d.id,
      title: d.title,
      state: d.state,
      revision: d.revision,
      ownerName: this.memberName(d.ownerId),
      objectiveName: objective?.name ?? "",
      recommendedName: rec?.name ?? null,
      evContributionMinor: rec?.evContributionMinor ?? null,
      pGoal: rec?.pGoal ?? null,
      closeCall: e?.result?.closeCall ?? false,
      why: why[d.state] ?? d.state,
      updatedAt: d.updatedAt,
    };
  }

  workView(w: WorkLink): WorkView {
    return {
      ...w,
      decisionTitle: this.state.decisions.find((d) => d.id === w.decisionId)?.title ?? "",
      assigneeName: this.memberName(w.assigneeId),
      evidence: this.state.evidence.filter((e) => e.workId === w.id && e.tenantId === w.tenantId),
    };
  }

  /** Recomputes what a goal still needs; a goal steers rankings only when nothing is missing. */
  refresh(o: Objective): Objective {
    const metric = this.state.metrics.find((m) => m.id === o.metricId && m.tenantId === o.tenantId);
    o.missing = objectiveReadiness(o, metric, this.tenantRows(o.tenantId).length);
    o.status = o.missing.length ? "draft" : "active";
    return o;
  }

  /** KPI cards computed during the current read-only request; a GET never changes the state, so one is enough. */
  kpiMemo: Map<string, KpiCard> | null = null;

  kpi(o: Objective): KpiCard {
    const memo = this.kpiMemo?.get(o.id);
    if (memo) return memo;
    const card = this.computeKpi(o);
    this.kpiMemo?.set(o.id, card);
    return card;
  }

  computeKpi(o: Objective): KpiCard {
    this.refresh(o);
    const metric = this.state.metrics.find((m) => m.id === o.metricId && m.tenantId === o.tenantId)!;
    const profile = currentProfile(this.state, o.tenantId);
    const rows = this.tenantRows(o.tenantId);
    const imp = this.state.imports.filter((i) => i.tenantId === o.tenantId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const fresh = metric.source === "not mapped" ? { state: "never" as const, ageHours: null } : freshness(imp?.createdAt ?? null, this.opts.now(), metric.freshnessHours);
    const nowMs = Date.parse(this.opts.now());
    const end = Math.floor(nowMs / DAY) * DAY + DAY;
    const weeks = 26;
    // No records means no observations: show nothing rather than a line of zeros.
    // One pass puts each row in its week; each week's metric then reads only its own rows.
    const first = end - weeks * 7 * DAY;
    const buckets: (typeof rows)[] = Array.from({ length: weeks }, () => []);
    for (const r of rows) {
      const i = Math.floor((rowTime(r) - first) / (7 * DAY));
      if (i >= 0 && i < weeks) buckets[i].push(r);
    }
    const series = (rows.length === 0 ? [] : buckets.map((_, i) => i)).map((i) => {
      const s = first + i * 7 * DAY;
      const v = computeMetric(metric.calc, buckets[i], { start: new Date(s).toISOString(), end: new Date(s + 7 * DAY).toISOString() });
      return v.kind === "value" ? { t: new Date(s).toISOString(), value: v.value } : null;
    }).filter((x): x is { t: string; value: number } => x !== null);
    const recent: ReturnType<typeof computeMetric> = rows.length === 0 ? { kind: "unknown", reason: "no records imported" } : computeMetric(metric.calc, buckets.slice(weeks - 13).flat(), { start: new Date(end - 13 * 7 * DAY).toISOString(), end: new Date(end).toISOString() });
    const actual = recent.kind === "value" ? recent.value : null;
    let forecast: KpiCard["forecast"] = null;
    let projection: KpiCard["projection"] = [];
    if (series.length >= 8 && o.deadline && !(o.direction === "increase" && !(o.targetValue > 0))) {
      const k = Math.max(1, Math.round((Date.parse(o.deadline) - end) / (7 * DAY)));
      if (metric.unit === "money") {
        const p = projectPeriod(series.map((x) => x.value), Math.min(k, 13), o.targetValue);
        if (p) {
          forecast = { value: Math.round(p.value), low: Math.round(p.low), high: Math.round(p.high), pHit: p.pHit };
          projection = p.path.map((v, i) => ({ t: new Date(end + i * 7 * DAY).toISOString(), value: Math.round(v) }));
        }
      } else {
        // A ratio is a level, not a flow: extrapolate the trend to the deadline week.
        const ys = series.map((x) => x.value);
        const { slope, intercept, residualSd } = linearFit(ys);
        const steps = Math.min(k, 13);
        projection = Array.from({ length: steps }, (_, i) => ({ t: new Date(end + i * 7 * DAY).toISOString(), value: intercept + slope * (ys.length + i) }));
        const v = projection[projection.length - 1].value;
        const band = 1.2816 * residualSd;
        const z = residualSd === 0 ? (v >= o.targetValue ? -Infinity : Infinity) : (o.targetValue - v) / residualSd;
        const pAbove = 1 - normalCdf(z);
        forecast = { value: v, low: v - band, high: v + band, pHit: o.direction === "increase" ? pAbove : 1 - pAbove };
      }
    }
    return {
      objectiveId: o.id,
      name: o.name,
      metricName: metric.name,
      unit: metric.unit,
      currency: profile.currency,
      status: o.status,
      direction: o.direction,
      baseline: o.baseline ? { value: o.baseline.value, label: `${o.baseline.periodStart.slice(0, 10)} → ${o.baseline.periodEnd.slice(0, 10)}` } : null,
      target: { value: o.targetValue, deadline: o.deadline },
      actual: metric.unit === "money" ? actual : (series[series.length - 1]?.value ?? (recent.kind === "value" ? recent.value : null)),
      forecast,
      freshness: fresh,
      source: metric.source,
      ownerName: o.ownerId ? this.memberName(o.ownerId) : null,
      series,
      projection,
      definition: metric.description,
      metricVersion: metric.version,
    };
  }

  // ---- imports, sources, documents ----

  importCsv(ctx: Ctx, csv: string, mapping: ImportMapping, sourceName: string, dryRun: boolean): { preview: ReturnType<typeof previewImport>; imported?: number; importId?: string; counts?: { rows: number; duplicates: number; missing: number; invalid: number } } {
    const S = this.state;
    const existing = new Set(this.tenantRows(ctx.tenant.id).map((r) => r.externalId));
    const preview = previewImport(csv, mapping, existing, currentProfile(S, ctx.tenant.id).currency);
    if (dryRun) return { preview };
    const importId = this.id("imp");
    for (const r of preview.rows) S.rows.push({ ...r, id: this.id("row"), tenantId: ctx.tenant.id, importId });
    S.imports.push({ id: importId, tenantId: ctx.tenant.id, actorId: ctx.actor.id, source: sourceName, createdAt: this.opts.now(), imported: preview.rows.length, duplicates: preview.duplicates.length, invalid: preview.invalid.length, missing: preview.missing.length });
    this.audit(ctx.tenant.id, ctx.actor.id, "import.committed", `import/${importId}`, null, null, ctx.correlationId, `${preview.rows.length} rows from ${sourceName}`);
    if (preview.rows.length)
      for (const m of S.metrics.filter((x) => x.tenantId === ctx.tenant.id && x.mapsFrom === "billing" && x.source === "not mapped")) {
        m.source = sourceName;
        m.version++;
        this.audit(ctx.tenant.id, ctx.actor.id, "metric.mapped", `metric/${m.id}`, m.version - 1, m.version, ctx.correlationId, m.source);
      }
    const counts = { rows: preview.rows.length, duplicates: preview.duplicates.length, missing: preview.missing.length, invalid: preview.invalid.length };
    const sample = { ...preview, rows: preview.rows.slice(0, IMPORT_SAMPLE), duplicates: preview.duplicates.slice(0, IMPORT_SAMPLE), missing: preview.missing.slice(0, IMPORT_SAMPLE), invalid: preview.invalid.slice(0, IMPORT_SAMPLE) };
    return { preview: sample, imported: preview.rows.length, importId, counts };
  }


  // ---- Compass, winning, defensibility ----

  tasks(tenantId: string): Task[] {
    return (this.state.tasks ??= []).filter((t) => t.tenantId === tenantId);
  }

  taskView(t: Task, score?: number, reasons?: string[], compass?: RankedTask["compass"]) {
    const { notes, ...rest } = t;
    return {
      ...rest,
      compass: compass ?? null,
      noteCount: notes?.length ?? 0,
      score: score ?? null,
      reasons: reasons ?? [],
      ownerName: t.ownerId ? this.memberName(t.ownerId) : null,
      goalName: t.goalId ? (this.state.objectives.find((o) => o.id === t.goalId)?.name ?? null) : null,
      decisionTitle: t.decisionId ? (this.state.decisions.find((d) => d.id === t.decisionId)?.title ?? null) : null,
    };
  }

  /** Counts behind P(D), P(A|D) and P(L|D,A), from decisions and Compass tasks alike. */
  loopCounts(tenantId: string): LoopCounts {
    const now = Date.parse(this.opts.now());
    const ds = this.state.decisions.filter((d) => d.tenantId === tenantId);
    const decided = ds.filter((d) => d.history.some((h) => h.state === "AwaitingApproval"));
    const good = decided.filter((d) => {
      const e = this.state.evaluations.find((x) => x.id === d.latestEvaluationId);
      const chosen = e?.result?.alternatives.find((a) => a.id === d.chosenAlternativeId);
      const objective = this.state.objectives.find((o) => o.id === d.objectiveId);
      return e?.status === "complete" && !!chosen?.eligible && objective?.status === "active" && e.result!.alternatives.some((a) => a.isBaseline);
    });
    const approved = ds.filter((d) => d.history.some((h) => h.state === "Approved"));
    const delivered = approved.filter((d) => d.state === "Measuring" || d.state === "Debriefed");
    const overdue = approved.filter((d) => ["Approved", "Executing", "DeliveryReview"].includes(d.state) && now - Date.parse(d.history.find((h) => h.state === "Approved")!.at) > d.horizonDays * DAY);
    const cancelled = approved.filter((d) => d.state === "Cancelled");
    const own = this.tasks(tenantId).filter((t) => !t.decisionId);
    const tasksDone = own.filter((t) => t.status === "done");
    const tasksLate = own.filter((t) => isOpenTask(t) && t.dueAt && Date.parse(t.dueAt) < now);
    return {
      decided: decided.length,
      goodDecisions: good.length,
      executed: delivered.length + overdue.length + cancelled.length + tasksDone.length + tasksLate.length,
      delivered: delivered.length + tasksDone.filter((t) => t.evidenceNote).length,
      measurable: delivered.length + tasksDone.length,
      learned: ds.filter((d) => d.state === "Debriefed").length + tasksDone.filter((t) => t.debrief).length,
    };
  }

  loop(tenantId: string): LoopStrength {
    return loopStrength(this.loopCounts(tenantId));
  }

  winning(tenantId: string) {
    const loop = this.loop(tenantId);
    const goals = this.state.objectives
      .filter((o) => o.tenantId === tenantId)
      .map((o) => {
        const k = this.kpi(o);
        if (k.status !== "active" || !k.forecast) return { objectiveId: o.id, name: o.name, pWin: k.status === "active" && k.forecast === null ? null : null, pWinTrendOnly: null, initiatives: 0, unit: k.unit };
        const sd = Math.max(1e-9, (k.forecast.high - k.forecast.value) / 1.2816);
        const g = { mean: k.forecast.value, sd, target: o.targetValue, direction: o.direction };
        const committed = this.state.decisions.filter((d) => d.tenantId === tenantId && d.objectiveId === o.id && ["Approved", "Executing", "DeliveryReview", "Measuring"].includes(d.state));
        const initiatives =
          k.unit === "money"
            ? committed.flatMap((d) => {
                const a = this.state.evaluations.find((e) => e.id === d.latestEvaluationId)?.result?.alternatives.find((x) => x.id === d.chosenAlternativeId);
                if (!a || a.evRevenueMinor === null) return [];
                const variance = a.scenarios.reduce((s, sc) => s + sc.probability * (sc.deltaRevenueMinor - a.evRevenueMinor!) ** 2, 0);
                return [{ ev: a.evRevenueMinor, variance, pExec: d.state === "Measuring" ? 1 : loop.pAgivenD }];
              })
            : [];
        return { objectiveId: o.id, name: o.name, pWin: goalWinProbability(g, initiatives), pWinTrendOnly: goalWinProbability(g, []), initiatives: initiatives.length, unit: k.unit };
      });
    return { loop, goals };
  }

  gettingStarted(tenantId: string) {
    const st = this.state;
    const tasks = this.tasks(tenantId);
    const steps = [
      { key: "data", label: "Connect your data", hint: "Import a billing or orders CSV so goals are measured, not guessed.", done: st.rows.some((r) => r.tenantId === tenantId) },
      { key: "goal", label: "Confirm a measurable goal", hint: "Give it an owner, a baseline, a target and a date.", done: st.objectives.some((o) => o.tenantId === tenantId && o.status === "active") },
      { key: "team", label: "Invite your team", hint: "Decisions need an independent approver; work needs owners.", done: st.members.filter((m) => m.tenantId === tenantId).length >= 2 },
      { key: "compare", label: "Compare options in Orion", hint: "List what you could do, plus doing nothing, and record what you expect.", done: st.evaluations.some((e) => e.tenantId === tenantId && e.status === "complete") },
      { key: "approve", label: "Approve a decision", hint: "Someone other than the proposer signs off on the numbers they saw.", done: st.approvals.some((a) => a.tenantId === tenantId && a.verdict === "approve") },
      { key: "deliver", label: "Finish a task with proof", hint: "Compass tracks the owner, the blockers and the evidence it was delivered.", done: tasks.some((t) => t.status === "done") || st.work.some((w) => w.tenantId === tenantId && w.state === "verified") },
      { key: "learn", label: "Close the loop", hint: "Compare what happened with the forecast, and note what the cycle left behind.", done: st.outcomes.some((o) => o.tenantId === tenantId && o.status !== "pending_review") || tasks.some((t) => t.debrief) },
    ];
    return steps;
  }

  defensibility(tenantId: string) {
    const moats = this.state.moats.filter((m) => m.tenantId === tenantId);
    const byKind: Record<string, number> = {};
    for (const m of moats) byKind[m.kind ?? "know_how"] = (byKind[m.kind ?? "know_how"] ?? 0) + 1;
    const pairs = this.state.forecasts.filter((f) => f.tenantId === tenantId).length + this.tasks(tenantId).filter((t) => t.debrief).length;
    // Cycles: each closed decision or debriefed task, in time order, with the advantage stacked so far.
    const closed = [
      ...this.state.outcomes.filter((o) => o.tenantId === tenantId && o.status !== "pending_review" && o.reviewedAt).map((o) => ({ at: o.reviewedAt!, title: this.state.decisions.find((d) => d.id === o.decisionId)?.title ?? "", ref: o.decisionId })),
      ...this.tasks(tenantId).filter((t) => t.debrief).map((t) => ({ at: t.debrief!.at, title: t.title, ref: t.id })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    let assets = 0;
    let value = 0;
    const cycles = closed.map((c, i) => {
      const left = moats.filter((m) => m.decisionId === c.ref || m.taskId === c.ref);
      assets += left.length;
      value += left.reduce((s, m) => s + (m.realizedMinor ?? moatPotentialMinor(m)), 0);
      return { cycle: i + 1, at: c.at, title: c.title, assetsLeft: left.map((m) => m.mechanism), cumulativeAssets: assets, cumulativeValueMinor: value };
    });
    return { assets: moats.length, byKind, decisionDataPairs: pairs, cycles, taskCalibration: taskCalibration(this.tasks(tenantId)), effortCalibration: effortCalibration(this.tasks(tenantId), Date.parse(this.opts.now())) };
  }

  taskFor(ctx: Ctx, id: string, edit = true): Task {
    const t = this.tasks(ctx.tenant.id).find((x) => x.id === id);
    if (!t) throw notFound();
    if (edit && ctx.actor.role === "operator" && t.ownerId && t.ownerId !== ctx.actor.id) throw forbidden("Operators can change only their own or unassigned tasks.");
    return t;
  }

  touch(t: Task, ctx: Ctx, action: string, detail: string | null = null): void {
    t.updatedAt = this.opts.now();
    t.revision++;
    this.audit(ctx.tenant.id, ctx.actor.id, action, `task/${t.id}`, t.revision - 1, t.revision, ctx.correlationId, detail);
  }

  newTask(ctx: Ctx, f: Pick<Task, "title" | "description" | "ownerId" | "doneWhen" | "dueAt" | "goalId" | "impact" | "confidence" | "effortDays" | "moat" | "scheduledAt" | "remindBefore" | "estimateMinutes" | "estimateSetAt"> & { origin?: string }): Task {
    const now = this.opts.now();
    const t: Task = { id: this.id("task"), key: nextTaskKey(this.state, ctx.tenant.id), tenantId: ctx.tenant.id, status: "todo", createdBy: ctx.actor.id, decisionId: null, workId: null, actionId: null, blockers: [], createdAt: now, updatedAt: now, startedAt: null, completedAt: null, evidenceNote: null, debrief: null, revision: 1, ...f };
    this.state.tasks!.push(t);
    this.audit(ctx.tenant.id, ctx.actor.id, "task.created", `task/${t.id}`, null, 1, ctx.correlationId, f.origin ? `${t.title} (recommended: ${f.origin})` : t.title);
    return t;
  }

  contextScope(tenantId: string) {
    return {
      now: this.opts.now(),
      members: this.state.members.filter((m) => m.tenantId === tenantId).map((m) => ({ id: m.id, name: m.name })),
      tasks: this.tasks(tenantId).map((t) => ({ id: t.id, key: t.key, title: t.title })),
      goals: this.state.objectives.filter((o) => o.tenantId === tenantId).map((o) => ({ id: o.id, name: o.name })),
    };
  }

  async notesView(ctx: Ctx, t: Task): Promise<TaskNotesResponse> {
    const notes = t.notes ?? [];
    if (!notes.length) return { notes: [], suggestions: [] };
    if (!this.opts.vault) throw new ApiError(501, "no_vault", "Encrypted context is not set up for this workspace.");
    const vault = await this.opts.vault(ctx.tenant.id);
    const views: TaskNoteView[] = [];
    for (const n of notes) {
      try {
        const { text, facts } = JSON.parse(await vault.open(n.sealed)) as { text: string; facts: TaskNoteView["facts"] };
        views.push({ id: n.id, at: n.at, by: n.by, byName: this.memberName(n.by), text, facts, storage: { alg: n.sealed.alg, kid: n.sealed.kid, bytes: Math.floor((n.sealed.ct.length * 3) / 4) } });
      } catch {
        // One unreadable note (sealed under another key, e.g. an old backup) must not hide the rest.
        views.push({ id: n.id, at: n.at, by: n.by, byName: this.memberName(n.by), text: "", unreadable: true, facts: { people: [], dates: [], amounts: [], percents: [], tasks: [], goals: [], signals: [], blocker: null }, storage: { alg: n.sealed.alg, kid: n.sealed.kid, bytes: Math.floor((n.sealed.ct.length * 3) / 4) } });
      }
    }
    const newest = [...views].reverse().find((v) => !v.unreadable);
    // Suggestions come from the newest readable note: what it implies that is not already true.
    return { notes: views.reverse(), suggestions: newest ? contextSuggestions(newest.facts, t) : [] };
  }

  /**
   * Ends a running timer session on a task: the entry goes in its log, the minutes in the audit trail
   * ("focus.logged"), and 25+ uninterrupted minutes count as a focus session ("focus.session").
   */
  endTimer(t: Task, ctx: Ctx, action: "pause" | "stop"): boolean {
    const now = this.opts.now();
    const st = timerState(t.timeLog, Date.parse(now));
    if (!st.running) {
      if (action === "stop" && st.started && !st.stopped) (t.timeLog ??= []).push({ at: now, action: "stop", by: ctx.actor.id });
      return false;
    }
    (t.timeLog ??= []).push({ at: now, action, by: st.by ?? ctx.actor.id });
    const minutes = Math.round((Date.parse(now) - Date.parse(st.since!)) / 60_000);
    const by = st.by ?? ctx.actor.id;
    this.audit(ctx.tenant.id, by, "focus.logged", `task/${t.id}`, t.revision, t.revision, ctx.correlationId, String(minutes));
    if (minutes >= FOCUS_SESSION_MIN) this.audit(ctx.tenant.id, by, "focus.session", `task/${t.id}`, t.revision, t.revision, ctx.correlationId, st.since);
    return true;
  }

  drop(t: Task, ctx: Ctx, reason: string): void {
    if (!isOpenTask(t)) throw new ApiError(409, "invalid_transition", `This task is ${t.status}.`);
    if (t.workId) throw new ApiError(409, "linked_to_decision", "This task delivers an approved decision: cancel the decision instead.");
    this.endTimer(t, ctx, "stop");
    t.status = "dropped";
    t.dropped = { reason, at: this.opts.now(), by: ctx.actor.id, savedDays: t.startedAt ? 0 : t.effortDays };
    for (const blk of t.blockers) blk.resolvedAt ??= this.opts.now();
    this.touch(t, ctx, "task.dropped", reason);
  }

  /** P(win) per goal, for weighting work by how much its goal needs it. */
  goalRisk(tenantId: string): Record<string, { name: string; pWin: number | null }> {
    return Object.fromEntries(this.winning(tenantId).goals.map((g) => [g.objectiveId, { name: g.name, pWin: g.pWin }]));
  }

  async directiveInput(tenantId: string): Promise<DirectiveInput> {
    const st = this.state;
    const profile = currentProfile(st, tenantId);
    const tpl = BUSINESS_TEMPLATES.find((x) => x.model === profile?.businessModel);
    const win = this.winning(tenantId);
    const live = ["Draft", "Evaluated", "NeedsEvidence", "AwaitingApproval", "Approved", "Executing", "DeliveryReview", "Measuring"];
    const decisions = st.decisions.filter((d) => d.tenantId === tenantId);
    return {
      now: this.opts.now(),
      tasks: this.tasks(tenantId),
      goals: st.objectives
        .filter((o) => o.tenantId === tenantId)
        .map((o) => this.refresh(o))
        .map((o) => ({ id: o.id, name: o.name, ownerId: o.ownerId, status: o.status, missing: o.missing.map((k) => MISSING_LABEL[k] ?? k), pWin: win.goals.find((g) => g.objectiveId === o.id)?.pWin ?? null, liveDecisions: decisions.filter((d) => d.objectiveId === o.id && live.includes(d.state)).length })),
      members: st.members.filter((m) => m.tenantId === tenantId),
      weakest: win.loop.weakest,
      playbook: tpl?.examples ?? [],
      interventionTargetMajor: tpl?.interventionTargetMajor ?? 10_000,
      calibrationBias: taskCalibration(this.tasks(tenantId)).bias,
      log: st.directives!.filter((l) => l.tenantId === tenantId),
      decisionTitles: decisions.map((d) => d.title),
      sharedPriorities: await this.sharedPrioritiesGap(tenantId),
    };
  }

  async sharedPrioritiesGap(tenantId: string): Promise<DirectiveInput["sharedPriorities"]> {
    const shared = await this.sharedContextFor(tenantId);
    return shared ? unworkedPriorities(shared, this.tasks(tenantId)).map((p) => ({ ...p, project: shared.project })) : [];
  }

  recView(r: Recommendation) {
    return { ...r, ownerName: r.ownerId ? this.memberName(r.ownerId) : null, goalName: r.goalId ? (this.state.objectives.find((o) => o.id === r.goalId)?.name ?? null) : null };
  }

  /** Operators see only recommendations meant for them; everyone else sees the team's. */
  visibleRecs(ctx: Ctx, recs: Recommendation[]): Recommendation[] {
    return ctx.actor.role === "operator" ? recs.filter((r) => r.ownerId === ctx.actor.id) : ctx.actor.role === "auditor" ? [] : recs;
  }

  /**
   * Fills what a goal is missing with sensible, clearly marked estimates, so it can steer work now and be
   * refined later: owner = who set it, data = the closest metric that has data, baseline = the last 13 weeks,
   * target = baseline plus the business's usual growth, deadline = 90 days out. Never invents data: with no
   * data at all, the source and baseline stay missing.
   */
  autofillObjective(o: Objective, actorId: string): void {
    const st = this.state;
    const now = Date.parse(this.opts.now());
    const rows = this.tenantRows(o.tenantId);
    const assumed = new Map((o.assumed ?? []).map((a) => [a.field, a]));
    const metrics = st.metrics.filter((m) => m.tenantId === o.tenantId);
    const measurable = (m: MetricDefinition | undefined) => !!m && !objectiveReadiness({ ...o, metricId: m.id, ownerId: "x", baseline: o.baseline ?? { value: 1, periodStart: "", periodEnd: "" }, deadline: "x", targetValue: 1 }, m, rows.length).includes("source");
    let metric = metrics.find((m) => m.id === o.metricId);
    if (!measurable(metric)) {
      const want = /\b(customers?|clients?|accounts?|sign ?ups?|users?|orders?|invoices?|deals?|count|number)\b/i.test(o.name) ? "count" : /\b(revenue|sales|income|mrr|arr|money|billing)\b/i.test(o.name) ? "money" : null;
      const alt = metrics.filter(measurable).sort((a, b) => Number(b.unit === want) - Number(a.unit === want))[0];
      if (alt) {
        o.metricId = alt.id;
        metric = alt;
        o.baseline = null; // a baseline from another metric no longer applies
        assumed.set("source", { field: "source", note: `Measured with “${alt.name}”, the closest metric that has data. Pick another on Goals.` });
      }
    }
    if (!o.ownerId) {
      const owner = st.members.find((m) => m.id === actorId && m.tenantId === o.tenantId) ?? st.members.find((m) => m.tenantId === o.tenantId && m.role === "admin");
      if (owner) {
        o.ownerId = owner.id;
        assumed.set("owner", { field: "owner", note: `${owner.name}, who set the goal. Reassign any time.` });
      }
    }
    if (!o.baseline && metric && measurable(metric)) {
      const end = Math.floor(now / DAY) * DAY + DAY;
      const window = { start: new Date(end - 13 * 7 * DAY).toISOString(), end: new Date(end).toISOString() };
      const v = computeMetric(metric.calc, rows, window);
      if (v.kind === "value") {
        o.baseline = { value: v.value, periodStart: window.start, periodEnd: window.end };
        assumed.set("baselinePeriod", { field: "baselinePeriod", note: "The last 13 weeks of your data." });
      }
    }
    if (!o.deadline) {
      o.deadline = new Date(now + 90 * DAY).toISOString();
      assumed.set("deadline", { field: "deadline", note: "90 days from when it was set." });
    }
    if (o.direction === "increase" && !(o.targetValue > 0) && o.baseline && o.baseline.value > 0) {
      const growth = BUSINESS_TEMPLATES.find((t) => t.model === currentProfile(st, o.tenantId)?.businessModel)?.growth ?? 0.1;
      const raw = o.baseline.value * (1 + growth);
      o.targetValue = metric?.unit === "ratio" ? Math.min(1, Math.round(raw * 1000) / 1000) : Math.ceil(raw);
      assumed.set("target", { field: "target", note: `${Math.round(growth * 100)}% above the baseline, a usual stretch for this kind of business.` });
    }
    o.assumed = [...assumed.values()];
  }

  async intakeScope(t: string): Promise<IntakeScope> {
      const win = this.winning(t);
      const tpl = BUSINESS_TEMPLATES.find((x) => x.model === currentProfile(this.state, t)?.businessModel);
      const shared = await this.sharedContextFor(t);
      return {
        now: this.opts.now(),
        currency: currentProfile(this.state, t)?.currency ?? "USD",
        goals: this.state
          .objectives.filter((o) => o.tenantId === t)
          .map((o) => this.refresh(o))
          .map((o) => ({ id: o.id, name: o.name, metricName: this.state.metrics.find((m) => m.id === o.metricId)?.name ?? "", status: o.status, pWin: win.goals.find((g) => g.objectiveId === o.id)?.pWin ?? null, direction: o.direction, deadline: o.deadline })),
        members: this.state.members.filter((m) => m.tenantId === t).map((m) => ({ id: m.id, name: m.name })),
        tasks: this.tasks(t).map((x) => ({ id: x.id, key: x.key, title: x.title, status: x.status })),
        decisions: this.state.decisions.filter((d) => d.tenantId === t).map((d) => ({ id: d.id, title: d.title, hypothesis: d.hypothesis, state: d.state, objectiveId: d.objectiveId })),
        outcomes: this.state
          .outcomes.filter((o) => o.tenantId === t && o.status !== "pending_review")
          .map((o) => ({ decisionId: o.decisionId, decisionTitle: this.state.decisions.find((d) => d.id === o.decisionId)?.title ?? "", goalMet: o.goalMet, next: o.next, lesson: o.reviewRationale, realization: o.predicted.evRevenueMinor ? o.measurement.incrementalTotalMinor / o.predicted.evRevenueMinor : null })),
        playbook: tpl?.examples ?? [],
        interventionTargetMajor: tpl?.interventionTargetMajor ?? 10_000,
        shared: shared ? { priorities: shared.priorities, decisions: shared.decisions } : null,
      };
  }

  aiConf(tenantId: string) {
    return this.state.aiConfig!.find((c) => c.tenantId === tenantId);
  }

  aiToday(tenantId: string) {
    const day = this.opts.now().slice(0, 10);
    let u = this.state.aiUsage!.find((x) => x.tenantId === tenantId && x.day === day);
    if (!u) {
      u = { tenantId, day, calls: 0, promptTokens: 0, completionTokens: 0 };
      // Keep a month of usage per workspace: enough to read spend, never a growing log.
      this.state.aiUsage = [...this.state.aiUsage!.filter((x) => x.tenantId !== tenantId || x.day >= new Date(Date.parse(this.opts.now()) - 31 * DAY).toISOString().slice(0, 10)), u];
    }
    return u;
  }


  ctxLink(tenantId: string): SharedContextLink | undefined {
    return this.state.sharedContext!.find((l) => l.tenantId === tenantId);
  }

  /** The decrypted shared context for a workspace, or null when none is linked or synced. */
  async sharedContextFor(tenantId: string): Promise<SharedContext | null> {
    const link = this.ctxLink(tenantId);
    if (!link?.snapshot || !this.opts.vault) return null;
    try {
      return JSON.parse(await (await this.opts.vault(tenantId)).open(link.snapshot)) as SharedContext;
    } catch {
      return null;
    }
  }

  async syncSharedContext(ctx: Ctx, link: SharedContextLink): Promise<void> {
    if (!this.opts.contextFetch || !this.opts.vault) throw new ApiError(501, "no_context_fetch", "Shared context is not available in this build.");
    const vault = await this.opts.vault(ctx.tenant.id);
    let key: string;
    try {
      key = await vault.open(link.sealedKey);
    } catch {
      link.lastError = "The saved ctx key was sealed with a key this workspace no longer has. Disconnect and connect again.";
      throw new ApiError(409, "context_key_unreadable", link.lastError);
    }
    let parsed: SharedContext;
    try {
      parsed = parseSharedContext(await this.opts.contextFetch(key, link.project), link.project);
    } catch (e) {
      link.lastError = e instanceof SharedContextError || e instanceof Error ? e.message : "Sync failed.";
      link.syncedAt = this.opts.now();
      throw new ApiError(e instanceof SharedContextError && e.code === "unauthorized" ? 403 : e instanceof SharedContextError && e.code === "not_found" ? 404 : 502, "context_sync_failed", link.lastError);
    }
    const changed = parsed.headHash !== link.headHash || !link.snapshot;
    link.snapshot = await vault.seal(JSON.stringify(parsed));
    Object.assign(link, { revision: parsed.revision, headHash: parsed.headHash, syncedAt: this.opts.now(), lastError: null });
    // The audit trail proves which version was seen (revision + head hash), never what it said.
    if (changed) this.audit(ctx.tenant.id, ctx.actor.id, "context.synced", `context/${link.project}`, null, parsed.revision, ctx.correlationId, `rev ${parsed.revision ?? "?"} · head ${parsed.headHash?.slice(0, 12) ?? "?"}`);
  }




  // ---- routes ----

  register(): void {
    registerWorkspace(this);
    registerGoals(this);
    registerImports(this);
    registerDecisions(this);
    registerWork(this);
    registerOutcomes(this);
    registerMoats(this);
    registerTasks(this);
    registerDirective(this);
    registerSharedContext(this);
    registerAi(this);
    registerSources(this);
    registerGovernance(this);
  }

  on(method: string, path: string, handler: Handler): void {
    const keys: string[] = [];
    const pattern = new RegExp(
      "^" +
        path.replace(/\{(\w+)\}/g, (_, k) => {
          keys.push(k);
          return "([\\w.-]+)";
        }) +
        "$",
    );
    this.routes.push({ method, pattern, keys, handler });
  }

}
