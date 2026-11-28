import type { CompassAdapter, CreateTaskInput } from "../compass-adapter";
import { CompassTimeout } from "../compass-adapter";
import type { CompassTask } from "../api-types";
import type { Fetch } from "./orion";

/**
 * The live Compass service (https://compass.archymedes.xyz), called as a Compass agent: Bearer token, the agent
 * routes Compass allows (src/api.ts AGENT_ROUTES upstream), and Compass's own rules. An agent proposes work into
 * its lane, records progress, debriefs finished work and reports project context; Compass judges every new task
 * with Jev itself, ranks it with Orion and asks people for what only they can decide.
 *
 * Idempotency: every task carries its action id in a marker line of its detail, so a write that timed out is
 * found before any retry (the CompassAdapter contract).
 */

export const COMPASS_LIVE = "https://compass.archymedes.xyz";
export const DEBRIEF_RESULTS = ["much-worse", "worse", "as-expected", "better", "much-better"] as const;
export type DebriefResult = (typeof DEBRIEF_RESULTS)[number];
export type Track = "revenue" | "data_loop" | "paid_access" | "trust" | "ownership" | "distribution" | "quality" | "other";

export interface LiveTask {
  id: string;
  title: string;
  detail: string;
  status: "open" | "doing" | "done" | "dropped";
  lane?: "team" | "agent";
  owner?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  projectId?: string | null;
  doneWhen?: string;
}

export interface Debrief {
  taskId: string;
  result: DebriefResult;
  /** Levels 0-4, as in Compass's debrief form. */
  effort: number;
  defensibility: number;
  quality: number;
  metric?: string;
  surprise?: string;
  lesson?: string;
  /** One follow-up task per line (max 5); Compass links each to this one. */
  next?: string;
}

export interface ProjectReport { project: string; summary: string; state: string; risks: string[]; nextSteps: string[] }

export class CompassError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface CompassLiveOptions {
  token: string;
  base?: string;
  fetch?: Fetch;
  timeoutMs?: number;
  /** Compass project the tasks belong to (must exist in Compass). */
  projectId?: string | null;
  track?: Track;
}

const MARKER = (actionId: string) => `[action:${actionId}]`;
const markerOf = (detail: string) => /\[action:([\w:.-]{1,120})\]/.exec(detail)?.[1] ?? null;
const toStatus = (s: LiveTask["status"]): CompassTask["status"] => (s === "done" || s === "dropped" ? "done" : s === "doing" ? "doing" : "todo");

export class CompassLive implements CompassAdapter {
  readonly kind = "remote" as const;
  private readonly base: string;
  private readonly doFetch: Fetch;

  constructor(private readonly opts: CompassLiveOptions) {
    if (!opts.token || opts.token.length < 32) throw new Error("A Compass agent token (32+ characters) is required.");
    this.base = (opts.base ?? COMPASS_LIVE).replace(/\/$/, "");
    this.doFetch = opts.fetch ?? ((u, i) => fetch(u, i));
  }

  // ---- CompassAdapter ----

  async findTaskByActionId(workspace: string, actionId: string): Promise<CompassTask | null> {
    const t = (await this.tasks()).find((x) => markerOf(x.detail) === actionId);
    return t ? this.toCompass(t, workspace) : null;
  }

  async createTask(workspace: string, input: CreateTaskInput): Promise<CompassTask> {
    // Reconcile first: a retried write must not create a second task.
    const existing = await this.findTaskByActionId(workspace, input.actionId);
    if (existing) return existing;
    const detail = [
      input.decisionId ? `Decision ${input.decisionId}.` : "",
      input.goalId ? `Goal ${input.goalId}.` : "",
      input.dueAt ? `Due ${input.dueAt.slice(0, 10)}.` : "",
      `Assignee in Archymedes OS: ${input.assignee}.`,
      MARKER(input.actionId),
    ].filter(Boolean).join("\n");
    let id: string;
    try {
      ({ id } = await this.call<{ id: string }>("POST", "/api/tasks", {
        title: input.title.slice(0, 200),
        detail,
        doneWhen: input.doneWhen.join("; ").slice(0, 400),
        steps: input.doneWhen.slice(0, 12),
        track: this.opts.track ?? "data_loop",
        lane: "agent",
        ...(this.opts.projectId ? { projectId: this.opts.projectId } : {}),
      }));
    } catch (e) {
      if (e instanceof CompassTimeout) {
        const landed = await this.findTaskByActionId(workspace, input.actionId);
        if (landed) return landed;
      }
      throw e;
    }
    return { id, workspace, projectId: this.opts.projectId ?? "default", actionId: input.actionId, title: input.title, doneWhen: input.doneWhen, assignee: input.assignee, status: "todo", createdAt: new Date().toISOString() };
  }

  async listTasks(workspace: string): Promise<CompassTask[]> {
    return (await this.tasks()).filter((t) => markerOf(t.detail)).map((t) => this.toCompass(t, workspace));
  }

  // ---- the rest of the agent surface ----

  async me(): Promise<{ who: string; agent: boolean }> {
    return this.call("GET", "/api/me");
  }

  /** Every open and finished task Compass shows this agent. */
  async tasks(): Promise<LiveTask[]> {
    const st = await this.call<{ list?: LiveTask[]; done?: LiveTask[] }>("GET", "/api/state");
    return [...(st.list ?? []), ...(st.done ?? []).map((t) => ({ ...t, status: "done" as const }))];
  }

  /** Records progress. Compass refuses `doing`/`done` while the task is blocked or awaits a person. */
  async setStatus(taskId: string, status: "doing" | "done"): Promise<{ ok: boolean; unlocked: { id: string; title: string }[] }> {
    return this.call("PATCH", `/api/tasks/${encodeURIComponent(taskId)}`, { status });
  }

  /** How finished work went; Compass compares it with Orion's prediction and calibrates. */
  async debrief(d: Debrief): Promise<{ ok: boolean; created: string[] }> {
    for (const k of ["effort", "defensibility", "quality"] as const)
      if (!Number.isInteger(d[k]) || d[k] < 0 || d[k] > 4) throw new CompassError(400, `${k} must be a level 0-4`);
    return this.call("POST", "/api/debriefs", d);
  }

  /** Ask a person for something an agent may not do or decide. */
  async intervene(taskId: string, kind: string, need: string): Promise<unknown> {
    return this.call("POST", "/api/interventions", { taskId, kind, need });
  }

  async reportContext(reports: ProjectReport[]): Promise<{ stored: string[]; unknown: string[] }> {
    return this.call("POST", "/api/context/report", { reports });
  }

  /** Active projects with their brief, open alerts and latest agent reports (what Compass shows agents). */
  async projects(): Promise<{ id: string; name: string; status: string; brief?: string; attention?: unknown[]; reports?: unknown[] }[]> {
    const r = await this.call<{ projects?: { id: string; name: string; status: string; brief?: string; attention?: unknown[]; reports?: unknown[] }[] }>("GET", "/api/projects");
    return (r.projects ?? []).filter((p) => p.status === "active");
  }

  async next(limit = 10): Promise<unknown> {
    return this.call("GET", `/api/agent/next?lane=all&limit=${limit}`);
  }

  private toCompass(t: LiveTask, workspace: string): CompassTask {
    return {
      id: t.id,
      workspace,
      projectId: t.projectId ?? "default",
      actionId: markerOf(t.detail) ?? "",
      title: t.title,
      doneWhen: (t.doneWhen ?? "").split(";").map((x) => x.trim()).filter(Boolean),
      assignee: t.owner ?? "",
      status: toStatus(t.status),
      createdAt: t.createdAt ?? "",
    };
  }

  private async call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.opts.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw new CompassTimeout();
      throw new CompassError(0, "Compass could not be reached.");
    }
    const data = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new CompassError(r.status, data.error ?? `Compass answered ${r.status}`);
    return data;
  }
}
