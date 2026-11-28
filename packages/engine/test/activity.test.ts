import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../src/api-types";
import { activitySince } from "../src/activity";

let seq = 0;
const ev = (action: string, resource: string, at: string, detail: string | null = null, actorId = "u1"): AuditEvent => ({ id: `a${++seq}`, tenantId: "t", seq, actorId, action, resource, beforeRevision: null, afterRevision: null, correlationId: "c", at, detail });
const names = { member: (id: string) => (id === "u1" ? "Ana" : "Ben"), task: (id: string) => (id === "t1" ? { key: "CMP-0001", title: "Ship FAQ" } : null), decision: (id: string) => (id === "d1" ? "Annual plan" : null) };

describe("since you last looked", () => {
  it("turns the audit trail after a date into short sentences, newest first, with something to open", () => {
    const items = activitySince([ev("task.created", "task/t1", "2026-11-25T08:00:00Z"), ev("task.done", "task/t1", "2026-11-26T08:00:00Z"), ev("approval.approve", "decision/d1", "2026-11-26T09:00:00Z", null, "u2"), ev("task.updated", "task/t1", "2026-11-26T10:00:00Z")], "2026-11-25T12:00:00Z", names);
    expect(items.map((i) => `${i.who} ${i.text}`)).toEqual(["Ben approved “Annual plan”", "Ana finished CMP-0001 “Ship FAQ” with proof"]);
    expect(items[0]).toMatchObject({ tone: "good", ref: { kind: "decision", id: "d1" } });
    expect(items[1].ref).toEqual({ kind: "task", id: "t1" });
  });
  it("never shows note text, and caps the list", () => {
    const items = activitySince(Array.from({ length: 40 }, () => ev("task.noted", "task/t1", "2026-11-26T08:00:00Z", "secret")), "2026-11-25T00:00:00Z", names);
    expect(items).toHaveLength(30);
    expect(JSON.stringify(items)).not.toContain("secret");
  });
});
