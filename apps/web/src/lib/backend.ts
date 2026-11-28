import type { EnterpriseState, EntRequest, EntResponse, SessionInfo } from "@archymedes/engine/api-types";
import { EnterpriseHost } from "@archymedes/engine/host";
import { masterKeyBytes, randomMasterKey, vaultProvider } from "@archymedes/engine/vault";
import { SharedContextError } from "@archymedes/engine/shared-context";
import type { VaultProvider } from "@archymedes/engine/vault";
import type { Persisted } from "@archymedes/engine/host";
import type { WorkspaceInput, WorkspaceSlices } from "@archymedes/engine/templates";
import { backupLocalFiles, restoreLocalFiles } from "./files";

/**
 * Where the workspace lives. "browser": the full engine runs in the page and
 * the workspace is saved in this browser — no account, nothing leaves the
 * device. "cloud": the same API on Cloudflare, shared by the team (enabled
 * with NEXT_PUBLIC_HOSTED=1 once sign-in is switched on).
 */
export interface Backend {
  readonly kind: "browser" | "cloud";
  session(): Promise<SessionInfo>;
  selectIdentity(memberId: string): Promise<void>;
  createWorkspace(input: WorkspaceInput): Promise<void>;
  request(req: EntRequest): Promise<EntResponse>;
  reset(): Promise<void>;
  /** Server-side sync of a connected source (cloud only). */
  syncSource?(workspaceId: string, sourceId: string): Promise<{ imported: number; duplicates: number }>;
  setSourceSecret?(workspaceId: string, sourceId: string, secret: string): Promise<void>;
  invite?(workspaceId: string, memberId: string): Promise<{ url: string }>;
  exportTenant(): Promise<{ slices: WorkspaceSlices; adminMemberId: string } | null>;
  /** The whole browser workspace as one JSON file (browser only). */
  /** A portable backup. `includeKey` (default true) adds the key that unlocks task context; without it, notes cannot be read after a restore. */
  backup?(opts?: { includeKey?: boolean }): Promise<string>;
  /** Replace the browser workspace with a backup; the page reloads afterwards (browser only). */
  restore?(json: string): Promise<void>;
}

export const BACKUP_FORMAT = "archymedes-os-backup";
export const SAVE_FAILED_EVENT = "archymedes:save-failed";

/** Check a backup file before it replaces anything. Throws a readable message. */
export function parseBackup(json: string): Persisted {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw new Error("This file is not a backup: it is not valid JSON.");
  }
  const b = doc as { format?: unknown; version?: unknown; data?: Partial<Persisted> };
  if (b?.format !== BACKUP_FORMAT) throw new Error("This file is not an Archymedes OS backup.");
  if (b.version !== 1) throw new Error(`This backup was made by a newer version (format ${String(b.version)}).`);
  const st = b.data?.state as unknown as Record<string, unknown> | undefined;
  const lists = ["tenants", "members", "profiles", "policies", "decisions", "evaluations", "approvals", "work", "evidence", "outcomes", "objectives", "metrics", "rows", "imports", "moats", "forecasts", "audit", "events", "outbox", "idempotency", "jobs"];
  if (!st || lists.some((k) => !Array.isArray(st[k]))) throw new Error("This backup is incomplete or damaged.");
  if (st.schemaVersion !== 1) throw new Error("This backup uses an unsupported workspace format.");
  if (!(st.tenants as unknown[]).length) throw new Error("This backup has no workspace in it.");
  return { state: b.data!.state!, compass: Array.isArray(b.data!.compass) ? b.data!.compass : [], actorId: typeof b.data!.actorId === "string" ? b.data!.actorId : null };
}

export const HOSTED = process.env.NEXT_PUBLIC_HOSTED === "1";
export const STATE_KEY = "archymedes.os.state.v1";

type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Row = EnterpriseState["rows"][number];

/**
 * Where imported data rows live. They are most of a workspace by size, never
 * change once imported, and can outgrow localStorage's ~5 MB, so they are kept
 * apart and written only when an import adds some.
 */
export interface RowStore {
  load(): Promise<Row[] | null>;
  save(rows: Row[]): Promise<void>;
}

export function memoryRowStore(): RowStore {
  let kept: Row[] | null = null;
  return { load: async () => kept, save: async (rows) => void (kept = rows.slice()) };
}

/** IndexedDB: no practical size cap, and it stores the objects without turning them into one big string. */
export function idbRowStore(name = "archymedes-os-rows"): RowStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  let db: Promise<IDBDatabase> | null = null;
  const tx = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const d = await (db ??= open());
    return new Promise<T>((resolve, reject) => {
      const t = d.transaction("kv", mode);
      const req = fn(t.objectStore("kv"));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error("IndexedDB write aborted"));
    });
  };
  return {
    load: async () => ((await tx("readonly", (st) => st.get("rows"))) as Row[] | undefined) ?? null,
    save: async (rows) => void (await tx("readwrite", (st) => st.put(rows, "rows"))),
  };
}

const defaultRowStore = (): RowStore => (typeof indexedDB === "undefined" ? memoryRowStore() : idbRowStore());

/** What localStorage holds: the workspace without its data rows, plus how many rows the row store should have. */
interface Core extends Persisted {
  rowsExternal?: { count: number };
}

/** The slices of one tenant, for moving a browser workspace into the cloud. */
export function tenantSlices(st: EnterpriseState, tenantId: string): WorkspaceSlices {
  const of = <T extends { tenantId: string }>(xs: T[] | undefined) => (xs ?? []).filter((x) => x.tenantId === tenantId);
  const latest = <T extends { tenantId: string; version: number }>(xs: T[]) => of(xs).sort((a, b) => b.version - a.version)[0];
  return {
    tenant: st.tenants.find((t) => t.id === tenantId)!,
    members: of(st.members),
    profile: latest(st.profiles),
    policy: latest(st.policies),
    metrics: of(st.metrics),
    objectives: of(st.objectives),
    rows: of(st.rows),
    imports: of(st.imports),
    decisions: of(st.decisions),
    evaluations: of(st.evaluations),
    approvals: of(st.approvals),
    work: of(st.work),
    evidence: of(st.evidence),
    outcomes: of(st.outcomes),
    moats: of(st.moats),
    forecasts: of(st.forecasts),
    outbox: of(st.outbox),
    tasks: of(st.tasks),
    sources: of(st.sources),
    documents: of(st.documents),
    audit: of(st.audit).map(({ seq: _seq, ...rest }) => rest),
  };
}

/** Write a workspace: rows to the row store only when they changed, everything else to localStorage. */
async function writeSplit(storage: KeyValue, rowStore: RowStore, data: Persisted, rowsChanged: boolean): Promise<void> {
  const rows = data.state.rows;
  const previousRows = rowsChanged ? await rowStore.load() : null;
  if (rowsChanged) await rowStore.save(rows);
  const core: Core = { ...data, state: { ...data.state, rows: [] }, rowsExternal: { count: rows.length } };
  try {
    storage.setItem(STATE_KEY, JSON.stringify(core));
  } catch (error) {
    if (rowsChanged) await rowStore.save(previousRows ?? []);
    throw error;
  }
}

async function readSplit(storage: KeyValue, rowStore: RowStore): Promise<{ data: Persisted; split: boolean } | null> {
  const raw = storage.getItem(STATE_KEY);
  if (!raw) return null;
  const core = JSON.parse(raw) as Core;
  // Older saves kept rows inline; they load as they are and are split on the next save.
  if (!core.rowsExternal) return { data: core, split: false };
  const rows = (await rowStore.load()) ?? [];
  if (rows.length !== core.rowsExternal.count) throw new Error("The saved workspace's imported rows are missing or incomplete. Your saved workspace has been kept; restore a backup to recover the data.");
  const { rowsExternal: _, ...p } = core;
  return { data: { ...p, state: { ...p.state, rows } }, split: true };
}

/** The saved workspace as a backup file, read straight from storage (works even when the app cannot start). */
export async function backupFromStorage(storage: KeyValue, rowStore: RowStore = defaultRowStore()): Promise<string | null> {
  try {
    const r = await readSplit(storage, rowStore);
    // Recovery keeps the context key too: without it, every task note in the file is unreadable.
    return r ? await portableBackup(r.data, storage.getItem(VAULT_KEY) ?? undefined) : null;
  } catch (error) {
    const core = storage.getItem(STATE_KEY);
    if (!core) return null;
    // Keep the original bytes available even when a complete restorable backup is impossible.
    const rows = await rowStore.load().catch(() => null);
    return JSON.stringify({ format: "archymedes-os-recovery", version: 1, savedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error), core, rows, contextKey: storage.getItem(VAULT_KEY) ?? undefined });
  }
}

async function portableBackup(data: Persisted, contextKey?: string): Promise<string> {
  if (data.state.schemaVersion !== 1) throw new Error("The saved workspace uses an unsupported format; download recovery data instead.");
  const files = await backupLocalFiles(data.state.documents ?? []);
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, savedAt: new Date().toISOString(), data, files, ...(contextKey ? { contextKey } : {}) });
}

/** Reads ctx-engine shared context through this site's relay (ctx-engine answers no CORS preflight). */
async function relayContextFetch(key: string, project: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch("/api/ctx", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Archymedes": "1", Authorization: `Bearer ${key}` }, body: JSON.stringify({ project }) });
  } catch {
    throw new SharedContextError("unreachable", "Could not reach the shared context relay. Check your connection.");
  }
  const b = (await res.json().catch(() => null)) as { context?: unknown; error?: { code?: string; message?: string } } | null;
  if (res.ok && b && "context" in b) return b.context;
  const code = b?.error?.code?.replace(/^ctx_/, "");
  if (code === "unauthorized" || code === "not_found" || code === "invalid") throw new SharedContextError(code, b!.error!.message ?? "Shared context refused.");
  throw new SharedContextError("unreachable", b?.error?.message ?? "Shared context is only reachable from the published site.");
}

/** The key that seals task context. Kept apart from the workspace store; travels only inside backups. */
export const VAULT_KEY = "archymedes.os.vault.v1";
function browserVault(storage: KeyValue): VaultProvider {
  let key: string | null = null;
  try {
    key = storage.getItem(VAULT_KEY);
    if (!key) {
      key = randomMasterKey();
      storage.setItem(VAULT_KEY, key);
    }
  } catch {
    key ??= randomMasterKey();
  }
  return vaultProvider(masterKeyBytes(key));
}

export function browserBackend(storage: KeyValue, now?: () => string, rowStore: RowStore = defaultRowStore()): Backend {
  let last: Persisted | null = null;
  // The rows array last written, and its length: rows are only ever appended (or replaced on reset).
  let savedRows: { ref: Row[]; length: number } | null = null;
  const contextVault = browserVault(storage);
  const host = new EnterpriseHost(
    {
      async load() {
        const r = await readSplit(storage, rowStore);
        last = r?.data ?? null;
        // An inline (older) save still has to move its rows out, so only a split save counts as written.
        savedRows = r?.split ? { ref: r.data.state.rows, length: r.data.state.rows.length } : null;
        return last;
      },
      async save(data) {
        last = data;
        const rows = data.state.rows;
        const changed = !savedRows || savedRows.ref !== rows || savedRows.length !== rows.length;
        try {
          await writeSplit(storage, rowStore, data, changed);
          savedRows = { ref: rows, length: rows.length };
        } catch {
          // Storage full or blocked: the session keeps working, but it won't survive a reload. Say so.
          if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVE_FAILED_EVENT));
        }
      },
    },
    // Model calls go straight from this browser to OpenRouter with the workspace's own key; nothing passes through Archymedes.
    { now, vault: contextVault, contextFetch: relayContextFetch, http: (url, init) => fetch(url, init), publicOrigin: typeof window === "undefined" ? undefined : window.location.origin },
  );
  return {
    kind: "browser",
    session: () => host.session(),
    selectIdentity: (id) => host.signIn(id),
    createWorkspace: (input) => host.createWorkspace(structuredClone(input)),
    request: (req) => host.request(structuredClone(req)),
    reset: () => host.resetAll(),
    async exportTenant() {
      const s = await host.session();
      const me = s.identities.find((i) => i.id === s.actorId);
      if (!me || !last) return null;
      const tenant = last.state.tenants.find((t) => t.workspaceId === me.workspaceId)!;
      const slices = tenantSlices(last.state, tenant.id);
      // Notes are sealed with this browser's key; the cloud seals them again with its own.
      const vault = await contextVault(tenant.id);
      const noteTransfers: NonNullable<WorkspaceSlices["noteTransfers"]> = [];
      for (const t of slices.tasks)
        for (const n of t.notes ?? []) {
          const payload = await vault.open(n.sealed).catch(() => null);
          if (payload) noteTransfers.push({ taskId: t.id, id: n.id, at: n.at, by: n.by, payload });
        }
      slices.tasks = slices.tasks.map(({ notes: _notes, ...t }) => t);
      return { slices: { ...slices, noteTransfers }, adminMemberId: me.id };
    },
    async backup(opts = {}) {
      await host.session();
      if (!last) throw new Error("There is no saved workspace to back up.");
      return portableBackup(last, opts.includeKey === false ? undefined : (storage.getItem(VAULT_KEY) ?? undefined));
    },
    async restore(json) {
      const data = parseBackup(json);
      await restoreLocalFiles(data.state.documents ?? [], (JSON.parse(json) as { files?: unknown }).files);
      const key = (JSON.parse(json) as { contextKey?: unknown }).contextKey;
      if (typeof key === "string" && key.length >= 40) storage.setItem(VAULT_KEY, key);
      await writeSplit(storage, rowStore, data, true);
    },
  };
}

export class BackendError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Archymedes": "1", ...(init.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message: string } };
  if (!res.ok) throw new BackendError(res.status, body.error?.message ?? `Request failed (${res.status})`);
  return body;
}

export function cloudBackend(): Backend {
  return {
    kind: "cloud",
    session: () => api<SessionInfo>("/api/session"),
    selectIdentity: async (memberId) => void (await api("/api/session", { method: "POST", body: JSON.stringify({ memberId }) })),
    createWorkspace: async (input) => void (await api("/api/workspaces", { method: "POST", body: JSON.stringify({ input }) })),
    async request(req) {
      const res = await fetch(`/api${req.path}`, {
        method: req.method,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Archymedes": "1", ...(req.idempotencyKey ? { "Idempotency-Key": req.idempotencyKey } : {}), ...(req.ifRevision !== undefined ? { "If-Match": String(req.ifRevision) } : {}) },
        ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    reset: async () => {
      window.location.href = "/auth/logout";
    },
    syncSource: (ws, id) => api(`/api/sources/${ws}/${id}/sync`, { method: "POST", body: "{}" }),
    setSourceSecret: async (ws, id, secret) => void (await api(`/api/sources/${ws}/${id}/secret`, { method: "PUT", body: JSON.stringify({ secret }) })),
    invite: (ws, memberId) => api<{ url: string }>("/api/invites", { method: "POST", body: JSON.stringify({ workspaceId: ws, memberId }) }),
    exportTenant: async () => null,
  };
}
