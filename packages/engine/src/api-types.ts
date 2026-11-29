import type { Freshness } from "./metrics";
import type { LoopStrength } from "./winning";
import type { Diagnosis, TrackRecord } from "./aftermath";
import type { DirectiveLog, MemberLoad, Recommendation } from "./directive";
import type { ContextFacts, ContextSuggestion } from "./context";
import type { Sealed } from "./vault";
import type { SharedContext } from "./shared-context";
import type { OrionVerdict } from "./orion-verdict";
import type {
  AlternativeInput,
  ComparisonMethod,
  DecisionSnapshot,
  DecisionState,
  EvaluationPolicy,
  EvaluationResult,
  GoalSpec,
  ImportMapping,
  Iso,
  MetricCalc,
  MetricUnit,
  MoatStage,
  OutcomeMeasurement,
  SourceRow,
} from "./types";

/**
 * The Enterprise API contract (spec §8). The desktop calls it over IPC today;
 * the same request/response shapes serve an HTTP deployment later.
 */
export type EntMethod = "GET" | "POST" | "PATCH";

export interface EntRequest {
  method: EntMethod;
  /** /v1/workspaces/{workspaceId}/… with an optional ?query. */
  path: string;
  body?: unknown;
  idempotencyKey?: string;
  /** Revision precondition: a stale one is 412. */
  ifRevision?: number;
}

export interface EntError {
  code: string;
  message: string;
  details?: Record<string, string | number>;
}

export interface EntResponse<T = unknown> {
  status: number;
  body: T;
}

// ---------------------------------------------------------------------------
// Records (all tenant-scoped)
// ---------------------------------------------------------------------------

export type Role = "admin" | "executive" | "lead" | "operator" | "finance" | "auditor";

export interface Tenant {
  id: string;
  name: string;
  workspaceId: string;
  /** The Compass workspace this tenant maps to; null = isolated local work store. */
  compassWorkspace: string | null;
}

export interface Member {
  id: string;
  tenantId: string;
  name: string;
  title: string;
  role: Role;
  department: string;
}

export type BusinessModel = "subscription" | "services" | "commerce";

export interface BusinessProfile {
  tenantId: string;
  version: number;
  name: string;
  businessModel: BusinessModel;
  currency: string;
  timezone: string;
  fiscalYearStartMonth: number;
  grossMarginBps: number | null;
  departments: string[];
  /** Which data may reach AI services. */
  aiDataPolicy: "none" | "aggregates_only" | "redacted_records";
  createdAt: Iso;
}

export interface PolicyVersion {
  tenantId: string;
  version: number;
  createdAt: Iso;
  createdBy: string;
  evaluation: EvaluationPolicy;
  /** Above this spend a finance approval is also required. */
  financeApprovalOverMinor: number;
  /** The decision owner may not approve their own decision. */
  requireIndependentApprover: boolean;
}

export interface MetricDefinition {
  id: string;
  tenantId: string;
  version: number;
  name: string;
  description: string;
  unit: MetricUnit;
  calc: MetricCalc;
  grain: "week" | "month";
  ownerId: string;
  source: string;
  freshnessHours: number;
  /** Mapped automatically by the first committed import of this kind. */
  mapsFrom?: "billing";
}

export interface Objective {
  id: string;
  tenantId: string;
  version: number;
  name: string;
  metricId: string;
  direction: "increase" | "decrease";
  baseline: { value: number; periodStart: Iso; periodEnd: Iso } | null;
  targetValue: number;
  deadline: Iso | null;
  ownerId: string | null;
  guardrails: string[];
  leadingIndicators: string[];
  interventionGoal: GoalSpec;
  status: "draft" | "active";
  missing: string[];
  /** Fields the system filled in because they were not given: estimates to refine, each with why. */
  assumed?: { field: "owner" | "source" | "baselinePeriod" | "deadline" | "target"; note: string }[];
  /** Set when a goal was created with autofill off: its gaps are only ever filled by hand. */
  manual?: boolean;
  createdAt: Iso;
}

export interface StateChange {
  state: DecisionState;
  at: Iso;
  actorId: string;
  revision: number;
  note?: string;
}

export interface Decision {
  id: string;
  tenantId: string;
  objectiveId: string;
  title: string;
  hypothesis: string;
  ownerId: string;
  state: DecisionState;
  revision: number;
  alternatives: AlternativeInput[];
  horizonDays: number;
  cohortSize: number;
  chosenAlternativeId: string | null;
  rationale: string | null;
  override: boolean;
  latestEvaluationId: string | null;
  cancelledReason: string | null;
  history: StateChange[];
  /** The decision whose reviewed outcome prompted this one: the lineage of a revised or expanded bet. */
  followUpOf?: string | null;
  createdAt: Iso;
  updatedAt: Iso;
}

export interface Evaluation {
  id: string;
  tenantId: string;
  decisionId: string;
  decisionRevision: number;
  status: "queued" | "complete" | "needs_evidence" | "failed";
  inputHash: string;
  snapshot: DecisionSnapshot;
  result: EvaluationResult | null;
  evaluatorVersion: string;
  modelProvenance: { evaluator: "deterministic"; model: null; promptVersion: null };
  policyVersion: number;
  createdAt: Iso;
  completedAt: Iso | null;
  expiresAt: Iso;
}

export type ApprovalVerdict = "approve" | "reject" | "request_evidence";

export interface Approval {
  id: string;
  tenantId: string;
  decisionId: string;
  evaluationId: string;
  decisionRevision: number;
  approverId: string;
  role: Role;
  verdict: ApprovalVerdict;
  reason: string;
  policyRule: string;
  active: boolean;
  createdAt: Iso;
}

export type WorkState = "sync_pending" | "sync_failed" | "linked" | "in_review" | "verified" | "cancelled";

export interface WorkLink {
  id: string;
  tenantId: string;
  decisionId: string;
  actionId: string;
  compassProjectId: string;
  compassTaskId: string | null;
  title: string;
  doneWhen: string[];
  assigneeId: string;
  state: WorkState;
  attempts: number;
  lastError: string | null;
  blockedReason: string | null;
  createdAt: Iso;
  updatedAt: Iso;
}

export interface Evidence {
  id: string;
  tenantId: string;
  workId: string;
  kind: "file" | "link" | "note" | "metric";
  title: string;
  digest: string;
  sensitivity: "public" | "internal" | "confidential";
  authorId: string;
  capturedAt: Iso;
  status: "submitted" | "accepted" | "rejected";
  reviewNote: string | null;
}

export interface Outcome {
  id: string;
  tenantId: string;
  decisionId: string;
  evaluationId: string;
  metricId: string;
  metricVersion: number;
  windowStart: Iso;
  windowEnd: Iso;
  measurement: OutcomeMeasurement;
  predicted: { evContributionMinor: number | null; evRevenueMinor: number | null; pGoal: number | null };
  goalMet: boolean;
  sourceRowIds: string[];
  status: "pending_review" | "verified" | "disputed";
  reviewerId: string | null;
  reviewRationale: string | null;
  next: "expand" | "revise" | "stop" | null;
  revisitOn: string | null;
  createdAt: Iso;
  reviewedAt: Iso | null;
}

/** What kind of hard-to-copy asset a cycle leaves behind. */
export type MoatKind = "customer_trust" | "integration" | "decision_data" | "process" | "proprietary_data" | "network" | "brand" | "switching_cost" | "know_how";

export const MOAT_KINDS: { kind: MoatKind; label: string }[] = [
  { kind: "customer_trust", label: "Customer trust" },
  { kind: "integration", label: "Deeper integration" },
  { kind: "decision_data", label: "Better decision data" },
  { kind: "process", label: "Repeatable process" },
  { kind: "proprietary_data", label: "Proprietary data" },
  { kind: "network", label: "Network effect" },
  { kind: "switching_cost", label: "Switching cost" },
  { kind: "brand", label: "Brand" },
  { kind: "know_how", label: "Know-how" },
];

export type TaskStatus = "todo" | "doing" | "blocked" | "done" | "dropped";

/** A Compass task: owner, done-when criteria, blockers, proof of delivery and a debrief. */
export interface Task {
  id: string;
  /** Human-readable Compass key, e.g. CMP-0042. */
  key: string;
  tenantId: string;
  title: string;
  description: string;
  status: TaskStatus;
  ownerId: string | null;
  createdBy: string;
  doneWhen: string[];
  dueAt: Iso | null;
  goalId: string | null;
  decisionId: string | null;
  workId: string | null;
  actionId: string | null;
  /** Expected impact on the goal, 1 (small) to 5 (large). */
  impact: number;
  /** Confidence in that impact, 0–1. */
  confidence: number;
  effortDays: number;
  moat: { kind: MoatKind; note: string; strength: number } | null;
  blockers: { id: string; text: string; createdAt: Iso; resolvedAt: Iso | null }[];
  createdAt: Iso;
  updatedAt: Iso;
  startedAt: Iso | null;
  completedAt: Iso | null;
  evidenceNote: string | null;
  debrief: { actualImpact: number; lesson: string; assetLeft: string | null; at: Iso; by: string } | null;
  /** Why the work was stopped, when it was dropped instead of finished. */
  dropped?: { reason: string; at: Iso; by: string; savedDays: number };
  /** The recommendation it came from, when the system proposed it. */
  origin?: string;
  /** Context notes, sealed: only who added each and when is readable without the workspace key. */
  notes?: { id: string; at: Iso; by: string; sealed: Sealed }[];
  /**
   * When it happens, as a time of day: the local date-time the person chose and their IANA zone,
   * e.g. {at: "2026-12-02T14:30", tz: "Asia/Singapore"} (see schedule.ts). Absent on older workspaces.
   */
  scheduledAt?: { at: string; tz: string } | null;
  /** Minutes before scheduledAt to remind (default 30). */
  remindBefore?: number;
  /** The person's estimate of the work, in minutes; set or changed only before the timer first starts. */
  estimateMinutes?: number | null;
  estimateSetAt?: Iso | null;
  /** Timer entries (see timer.ts): elapsed time and whether it runs are derived from this log. */
  timeLog?: { at: Iso; action: "start" | "pause" | "stop"; by: string }[];
  revision: number;
}

export interface MoatAsset {
  id: string;
  tenantId: string;
  decisionId: string;
  taskId?: string;
  kind?: MoatKind;
  mechanism: string;
  ownerId: string;
  horizonMonths: number;
  stage: MoatStage;
  pCreatedRetained: number;
  conditionalValueMinor: number;
  evidence: string[];
  realizedMinor: number | null;
}

export interface AuditEvent {
  id: string;
  tenantId: string;
  seq: number;
  actorId: string;
  action: string;
  resource: string;
  beforeRevision: number | null;
  afterRevision: number | null;
  correlationId: string;
  at: Iso;
  detail: string | null;
}

export interface DomainEvent {
  eventId: string;
  type: string;
  tenantId: string;
  timestamp: Iso;
  aggregateId: string;
  aggregateVersion: number;
  schemaVersion: 1;
  correlationId: string;
}

export interface OutboxAction {
  actionId: string;
  tenantId: string;
  decisionId: string;
  decisionRevision: number;
  approvalIds: string[];
  workId: string;
  state: "pending" | "done" | "dead" | "cancelled_stale";
  attempts: number;
  nextAttemptAt: Iso;
  lastError: string | null;
}

export interface StoredRow extends SourceRow {
  id: string;
  tenantId: string;
  importId: string;
}

export interface ImportRecord {
  id: string;
  tenantId: string;
  actorId: string;
  source: string;
  createdAt: Iso;
  imported: number;
  duplicates: number;
  invalid: number;
  missing: number;
}

export type SourceKind = "upload" | "csv_url" | "stripe";

export interface Source {
  id: string;
  tenantId: string;
  kind: SourceKind;
  name: string;
  /** https URL for csv_url sources. */
  url: string | null;
  mapping: ImportMapping | null;
  createdAt: Iso;
  createdBy: string;
  lastSyncAt: Iso | null;
  lastResult: { imported: number; duplicates: number; invalid: number; missing: number } | null;
  lastError: string | null;
  /** A connector credential is held server-side (never returned). */
  hasSecret: boolean;
}

export type AttachKind = "goal" | "decision" | "task";

export interface DocumentRecord {
  id: string;
  tenantId: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  /** First characters of text documents, for search and context. */
  preview: string;
  /** Where the bytes live: the browser (trial) or cloud storage. */
  storage: "browser" | "cloud";
  attachedTo: { kind: AttachKind; id: string } | null;
  uploadedBy: string;
  uploadedAt: Iso;
}

export interface ForecastRecord {
  id: string;
  tenantId: string;
  decisionTitle: string;
  p: number;
  outcome: 0 | 1;
  at: Iso;
}

export interface CompassTask {
  id: string;
  workspace: string;
  projectId: string;
  actionId: string;
  title: string;
  doneWhen: string[];
  assignee: string;
  status: "todo" | "doing" | "done";
  createdAt: Iso;
}

export interface EnterpriseState {
  schemaVersion: 1;
  seq: number;
  tenants: Tenant[];
  members: Member[];
  profiles: BusinessProfile[];
  policies: PolicyVersion[];
  metrics: MetricDefinition[];
  objectives: Objective[];
  decisions: Decision[];
  evaluations: Evaluation[];
  approvals: Approval[];
  work: WorkLink[];
  evidence: Evidence[];
  outcomes: Outcome[];
  moats: MoatAsset[];
  /** Compass tasks. Optional so stores saved before Compass moved inside still load. */
  tasks?: Task[];
  /** OpenRouter connection per workspace: the key is sealed; only its last four characters are readable. */
  aiConfig?: { tenantId: string; sealedKey: Sealed; keyHint: string; model: string; connectedBy: string; connectedAt: Iso }[];
  /** Model calls per workspace per day, for the spend ceiling and the Settings readout. */
  aiUsage?: { tenantId: string; day: string; calls: number; promptTokens: number; completionTokens: number }[];
  /** Link to ctx-engine shared project context: key and snapshot sealed with the workspace vault. */
  sharedContext?: SharedContextLink[];
  /** Accepted and dismissed recommendations: how the prime directive learns what this company acts on. */
  directives?: DirectiveLog[];
  sources?: Source[];
  documents?: DocumentRecord[];
  audit: AuditEvent[];
  events: DomainEvent[];
  outbox: OutboxAction[];
  rows: StoredRow[];
  imports: ImportRecord[];
  forecasts: ForecastRecord[];
  idempotency: { scope: string; bodyHash: string; response: EntResponse }[];
  jobs: { id: string; tenantId: string; evaluationId: string; state: "queued" | "done" }[];
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface SeriesPoint {
  t: Iso;
  value: number;
}

export interface KpiCard {
  objectiveId: string;
  name: string;
  metricName: string;
  unit: MetricUnit;
  currency: string;
  status: Objective["status"];
  direction: Objective["direction"];
  baseline: { value: number; label: string } | null;
  target: { value: number; deadline: Iso | null };
  actual: number | null;
  /** Projected value for the period ending at the deadline, with its 80% band and P(hit). */
  forecast: { value: number; low: number; high: number; pHit: number } | null;
  freshness: Freshness;
  source: string;
  ownerName: string | null;
  series: SeriesPoint[];
  projection: SeriesPoint[];
  definition: string;
  metricVersion: number;
}

export interface DecisionSummary {
  id: string;
  title: string;
  state: DecisionState;
  revision: number;
  ownerName: string;
  objectiveName: string;
  recommendedName: string | null;
  evContributionMinor: number | null;
  pGoal: number | null;
  closeCall: boolean;
  why: string;
  updatedAt: Iso;
}

export interface WorkView extends WorkLink {
  decisionTitle: string;
  assigneeName: string;
  evidence: Evidence[];
}

export interface TodayView {
  me: Member;
  tenant: Tenant;
  profile: BusinessProfile;
  kpis: KpiCard[];
  attention: DecisionSummary[];
  work: WorkView[];
  outcomes: (Outcome & { decisionTitle: string })[];
  blockers: string[];
  calibration: { n: number; score: number | null; baseline: number | null; skill: number | null; points: ForecastRecord[] };
  moat: { proposedMinor: number; verifiedMinor: number; realizedMinor: number; assets: number };
  winning: {
    loop: LoopStrength;
    goals: { objectiveId: string; name: string; pWin: number | null; pWinTrendOnly: number | null; initiatives: number; unit: MetricUnit }[];
  };
  gettingStarted: { key: string; label: string; hint: string; done: boolean }[];
  defensibility: Defensibility;
  tasks: TaskView[];
  revisits: Revisit[];
  trackRecord: TrackRecord;
}

export interface Defensibility {
  assets: number;
  byKind: Record<string, number>;
  /** Forecast/outcome pairs collected: the decision data only this company has. */
  decisionDataPairs: number;
  cycles: { cycle: number; at: Iso; title: string; assetsLeft: string[]; cumulativeAssets: number; cumulativeValueMinor: number }[];
  taskCalibration: { n: number; meanAbsError: number | null; bias: number | null };
  /** Actual ÷ estimated time on finished, timed tasks (see timer.ts effortCalibration). */
  effortCalibration?: { n: number; ratio: number | null; factor: number };
}

export interface RecommendationView extends Recommendation {
  ownerName: string | null;
  goalName: string | null;
}

/** GET /directive: the prime directive for the caller, the recommendations and the team's load. */
export interface DirectiveView {
  prime: { task: TaskView; why: string[] } | { recommendation: RecommendationView } | null;
  recommendations: RecommendationView[];
  capacity: (MemberLoad & { name: string })[];
  capacityDays: number;
  learning: { accepted: number; dismissed: number };
  /** Days of planned work the drop recommendations would free. */
  freeableDays: number;
  /** Days of work already dropped instead of done. */
  savedDays: number;
}

export interface SharedContextLink {
  tenantId: string;
  project: string;
  sealedKey: Sealed;
  /** Last four characters of the key, to tell keys apart. */
  keyHint: string;
  snapshot: Sealed | null;
  revision: number | null;
  headHash: string | null;
  syncedAt: Iso | null;
  lastError: string | null;
  connectedBy: string;
  connectedAt: Iso;
}

/** GET /shared-context: decrypted for the caller; the key itself is never returned. */
export type SharedContextView =
  | { connected: false; canConnect: boolean }
  | { connected: true; canConnect: boolean; project: string; keyHint: string; revision: number | null; headHash: string | null; syncedAt: Iso | null; lastError: string | null; context: SharedContext | null; unworked: SharedContext["priorities"]; storage: { alg: string; kid: string } };

/** A decrypted context note with what the engine read from it. */
export interface TaskNoteView {
  id: string;
  at: Iso;
  by: string;
  byName: string;
  text: string;
  /** Sealed under a key this workspace does not hold (e.g. restored without it). */
  unreadable?: boolean;
  facts: ContextFacts;
  /** How it is stored: shown behind a disclosure, never needed to use it. */
  storage: { alg: string; kid: string; bytes: number };
}

export interface TaskNotesResponse {
  notes: TaskNoteView[];
  suggestions: ContextSuggestion[];
}

export interface TaskView extends Omit<Task, "notes"> {
  noteCount: number;
  /** Compass's simulation over Orion's beliefs: how often first, how often top five, likely rank range. */
  compass: { pFirst: number; pTop: number; rankLo: number; rankHi: number } | null;
  score: number | null;
  reasons: string[];
  ownerName: string | null;
  goalName: string | null;
  decisionTitle: string | null;
}

export interface DecisionDetail {
  decision: Decision;
  objective: Objective;
  evaluations: Evaluation[];
  approvals: Approval[];
  work: WorkView[];
  outcomes: Outcome[];
  moats: MoatAsset[];
  policy: PolicyVersion;
  canApprove: boolean;
  canEdit: boolean;
  /** One diagnosis per outcome, keyed by outcome id: what the measurement says about the forecast. */
  aftermath: Record<string, Diagnosis>;
  /** The workspace's forecasting track record, and the forecast adjusted by it. */
  trackRecord: TrackRecord;
  adjustedEvRevenueMinor: number | null;
  /** Orion's own engine on the latest evaluation: JEV bands, robustness, confidence, decide-now-or-learn. */
  orion: OrionVerdict | null;
  /** Reviewed outcomes of other decisions on the same goal. */
  lessons: Lesson[];
  parent: { id: string; title: string } | null;
  followUps: { id: string; title: string; state: DecisionState }[];
}

export interface Lesson {
  decisionId: string;
  title: string;
  lesson: string;
  next: Outcome["next"];
  status: Outcome["status"];
  realization: number | null;
  headline: string;
  at: Iso;
}

/** A reviewed outcome whose revisit date has come (or comes this week) and has no follow-up yet. */
export interface Revisit {
  outcomeId: string;
  decisionId: string;
  title: string;
  lesson: string;
  next: "expand" | "revise";
  revisitOn: string;
  overdue: boolean;
}

export type OutcomeRow = Outcome & { decisionTitle: string; diagnosis: Diagnosis };

export interface SessionInfo {
  actorId: string | null;
  identities: { id: string; name: string; title: string; role: Role; workspaceId: string; tenantName: string }[];
}

export interface OutcomeRequestBody {
  method: ComparisonMethod;
  treatedValues: number[];
  comparisonValues: number[];
  windowStart: Iso;
  windowEnd: Iso;
}
