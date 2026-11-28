import type { RecordBody } from "../events";

/** Runtime-neutral fetch shape (Workers, Bun, Node). */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * A source the vault syncs (architecture §6). `delta` pulls everything changed since `cursor` and must be safe to
 * call twice: pushes only wake a sync, and alarms reconcile anything a push missed.
 */
export interface Delta {
  records: RecordBody[];
  /** Deleted at the source: the vault records a deletion event. */
  deleted?: string[];
  next: string;
  /** More pages are waiting: call again (alarms page through big backfills). */
  more: boolean;
}

export interface Connector {
  id: string;
  account: string;
  delta(cursor: string | null): Promise<Delta>;
}

export class ConnectorError extends Error {
  constructor(
    readonly code: "unauthorized" | "unavailable" | "invalid" | "resync",
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}
