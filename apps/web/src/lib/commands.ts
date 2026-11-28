"use client";

import type { Command } from "@archymedes/engine/command";
import type { TaskView } from "@archymedes/engine/api-types";

type Call = <T>(method: "GET" | "POST", path: string, body?: unknown) => Promise<T>;

/** Runs a parsed command through the same API the buttons use. Returns a task to open, if any. */
export async function runCommand(call: Call, c: Command): Promise<{ openTask?: string; go?: string; message: string }> {
  switch (c.kind) {
    case "go":
      return { go: c.page, message: "" };
    case "open":
      return { openTask: c.taskId, message: "" };
    case "create": {
      const r = await call<{ task: TaskView }>("POST", "/tasks", { title: c.title, ...(c.ownerId ? { ownerId: c.ownerId } : {}), ...(c.dueAt ? { dueAt: c.dueAt.slice(0, 10) } : {}), ...(c.impact ? { impact: c.impact } : {}), ...(c.goalId ? { goalId: c.goalId } : {}), ...(c.effortDays ? { effortDays: c.effortDays } : {}) });
      return { openTask: r.task.id, message: `Added ${r.task.key}` };
    }
    case "status":
      await call("POST", `/tasks/${c.taskId}`, { status: c.status });
      return { message: c.status === "doing" ? "Started" : "Moved to To do" };
    case "done":
      await call("POST", `/tasks/${c.taskId}/done`, { evidenceNote: c.evidence });
      return { openTask: c.taskId, message: "Done. Debrief it when the result is in." };
    case "block":
      await call("POST", `/tasks/${c.taskId}/blockers`, { text: c.text });
      return { message: "Blocker added" };
    case "unblock": {
      const { tasks } = await call<{ tasks: TaskView[] }>("GET", "/tasks");
      const t = tasks.find((x) => x.id === c.taskId);
      for (const b of t?.blockers.filter((x) => !x.resolvedAt) ?? []) await call("POST", `/tasks/${c.taskId}/blockers/${b.id}/resolve`, {});
      return { message: "Blockers resolved" };
    }
    case "assign":
      await call("POST", `/tasks/${c.taskId}`, { ownerId: c.ownerId });
      return { message: "Assigned" };
    case "due":
      await call("POST", `/tasks/${c.taskId}`, { dueAt: c.dueAt.slice(0, 10) });
      return { message: "Due date set" };
    case "drop":
      await call("POST", `/tasks/${c.taskId}/drop`, { reason: c.reason });
      return { message: "Dropped" };
    case "note":
      await call("POST", `/tasks/${c.taskId}/notes`, { text: c.text });
      return { openTask: c.taskId, message: "Context added, encrypted" };
    case "syncContext": {
      const r = await call<{ revision: number | null }>("POST", "/shared-context/sync", {});
      return { message: `Shared context read (revision ${r.revision ?? "?"})` };
    }
    case "impact":
      await call("POST", `/tasks/${c.taskId}`, { impact: c.impact });
      return { message: "Impact updated" };
  }
}
