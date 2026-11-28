import { describe, expect, it } from "vitest";
import { parseCommand, parseDate } from "../src/command";
import type { CmdContext } from "../src/command";
import { contextSuggestions, extractContext } from "../src/context";
import { vaultProvider } from "../src/vault";

const NOW = "2026-11-25T08:00:00.000Z"; // a Wednesday
const ctx: CmdContext = {
  now: NOW,
  meId: "m1",
  members: [{ id: "m1", name: "Alex Admin" }, { id: "m2", name: "Casey Kim" }, { id: "m3", name: "Jordan Reyes" }],
  goals: [{ id: "g1", name: "Improve net recurring revenue" }],
  pages: [{ id: "compass", label: "Compass" }, { id: "today", label: "Today" }],
  tasks: [
    { id: "t4", key: "CMP-0004", title: "Clean up duplicate customer records", status: "blocked" },
    { id: "t5", key: "CMP-0005", title: "Write the pricing FAQ", status: "todo" },
  ],
  currentTaskId: "t5",
};
const cmd = (s: string) => {
  const r = parseCommand(s, ctx);
  if (!r.ok) throw new Error(r.error);
  return r.command;
};

describe("commands, typed or spoken", () => {
  it("navigates", () => {
    expect(cmd("go to compass")).toEqual({ kind: "go", page: "compass" });
    expect(cmd("Today")).toEqual({ kind: "go", page: "today" });
  });
  it("creates a task with owner, due date, impact, effort and goal", () => {
    expect(cmd("add task call the ten largest renewals for Jordan due friday impact 4, 2 days for Improve net recurring revenue")).toEqual({ kind: "create", title: "Call the ten largest renewals", ownerId: "m3", dueAt: "2026-11-27T00:00:00.000Z", impact: 4, effortDays: 2, goalId: "g1" });
    expect(cmd("remind me to send the board pack tomorrow")).toMatchObject({ kind: "create", ownerId: "m1" });
  });
  it("finds tasks by key, spoken key, title words, or 'it'", () => {
    expect(cmd("start CMP-5")).toEqual({ kind: "status", taskId: "t5", status: "doing" });
    expect(cmd("start c m p five")).toMatchObject({ taskId: "t5" });
    expect(cmd("start task 4")).toMatchObject({ taskId: "t4" });
    expect(cmd("start the pricing faq")).toMatchObject({ taskId: "t5" });
    expect(cmd("start it")).toMatchObject({ taskId: "t5" });
  });
  it("never reads 'to' or 'for' as a task number", () => {
    expect(cmd("assign this task to Casey")).toEqual({ kind: "assign", taskId: "t5", ownerId: "m2" });
    expect(cmd("drop this task for now")).toMatchObject({ kind: "drop", taskId: "t5" });
    expect(parseCommand("assign task to Casey", { ...ctx, currentTaskId: null }).ok).toBe(false);
    expect(cmd("note CMP-4: it is live now")).toMatchObject({ kind: "note", taskId: "t4" });
  });
  it("marks done only with proof", () => {
    expect(cmd("mark CMP-5 done: live at /pricing#faq")).toEqual({ kind: "done", taskId: "t5", evidence: "live at /pricing#faq" });
    expect(cmd("pricing FAQ is done, proof the page is published")).toEqual({ kind: "done", taskId: "t5", evidence: "the page is published" });
    const r = parseCommand("mark CMP-5 done", ctx);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("proof");
  });
  it("blocks, unblocks, assigns, reschedules, drops and re-scores", () => {
    expect(cmd("block CMP-5 waiting on legal review")).toEqual({ kind: "block", taskId: "t5", text: "Waiting on legal review" });
    expect(cmd("CMP-5 is blocked by missing copy")).toEqual({ kind: "block", taskId: "t5", text: "Missing copy" });
    expect(cmd("unblock CMP-4")).toEqual({ kind: "unblock", taskId: "t4" });
    expect(cmd("assign CMP-5 to Casey")).toEqual({ kind: "assign", taskId: "t5", ownerId: "m2" });
    expect(cmd("move CMP-5 due next week")).toEqual({ kind: "due", taskId: "t5", dueAt: "2026-12-02T00:00:00.000Z" });
    expect(cmd("drop CMP-4 because the CRM is being replaced")).toEqual({ kind: "drop", taskId: "t4", reason: "the CRM is being replaced" });
    expect(cmd("set impact of CMP-5 to 5")).toEqual({ kind: "impact", taskId: "t5", impact: 5 });
  });
  it("reads the shared context on request", () => {
    expect(cmd("sync shared context")).toEqual({ kind: "syncContext" });
  });
  it("adds context to a task", () => {
    expect(cmd("note CMP-5: Casey says customers ask about annual pricing")).toEqual({ kind: "note", taskId: "t5", text: "Casey says customers ask about annual pricing" });
  });
  it("explains what it did not understand instead of guessing", () => {
    expect(parseCommand("frobnicate the widgets", ctx).ok).toBe(false);
    expect(parseCommand("block it", { ...ctx, currentTaskId: null }).ok).toBe(false);
  });
  it("reads dates", () => {
    expect(parseDate("tomorrow", NOW)).toBe("2026-11-26T00:00:00.000Z");
    expect(parseDate("monday", NOW)).toBe("2026-11-30T00:00:00.000Z");
    expect(parseDate("in 2 weeks", NOW)).toBe("2026-12-09T00:00:00.000Z");
    expect(parseDate("dec 3", NOW)).toBe("2026-12-03T00:00:00.000Z");
    expect(parseDate("3rd of january", NOW)).toBe("2027-01-03T00:00:00.000Z");
    expect(parseDate("whenever", NOW)).toBeNull();
  });
});

describe("context is read by the engine", () => {
  const scope = { now: NOW, members: ctx.members, tasks: ctx.tasks, goals: ctx.goals };
  it("extracts people, dates, amounts, percentages, tasks, goals and signals", () => {
    const f = extractContext("Casey says the Acme renewal ($12k) is at risk; waiting on legal review until friday. Churn up 3% — see CMP-0004 and Improve net recurring revenue.", scope);
    expect(f.people.map((p) => p.name)).toEqual(["Casey Kim"]);
    expect(f.dates).toEqual([{ text: "friday", iso: "2026-11-27T00:00:00.000Z" }]);
    expect(f.amounts).toEqual([{ text: "$12k", value: 12000, currency: "USD" }]);
    expect(f.percents).toEqual([{ text: "3%", value: 0.03 }]);
    expect(f.tasks).toEqual([{ id: "t4", key: "CMP-0004" }]);
    expect(f.goals.map((g) => g.id)).toEqual(["g1"]);
    expect(f.signals).toEqual(expect.arrayContaining(["risk", "customer", "blocker"]));
    expect(f.blocker).toBe("waiting on legal review");
  });
  it("turns context into one-click suggestions, skipping what is already true", () => {
    const f = extractContext("Waiting on legal review. Deadline is dec 3. Jordan will take it.", scope);
    const s = contextSuggestions(f, { status: "todo", dueAt: null, ownerId: null, blockers: [] });
    expect(s.map((x) => x.kind)).toEqual(["block", "due", "assign"]);
    expect(contextSuggestions(f, { status: "done", dueAt: null, ownerId: null, blockers: [] })).toEqual([]);
  });
});

describe("context is encrypted at rest", () => {
  it("seals large values too", async () => {
    const v = await vaultProvider(new Uint8Array(32).fill(2))("t");
    const big = "x".repeat(2_000_000);
    expect(await v.open(await v.seal(big))).toBe(big);
  }, 60_000); // 2 MB through AES-GCM
  const key = new Uint8Array(32).fill(7);
  it("round-trips, uses a fresh IV each time, and keeps workspaces apart", async () => {
    const vaults = vaultProvider(key);
    const a = await vaults("tenant-a");
    const s1 = await a.seal("secret renewal terms");
    const s2 = await a.seal("secret renewal terms");
    expect(s1.ct).not.toContain("secret");
    expect(s1.iv).not.toBe(s2.iv);
    expect(await a.open(s1)).toBe("secret renewal terms");
    const b = await vaults("tenant-b");
    await expect(b.open(s1)).rejects.toThrow();
    await expect(b.open({ ...s1, kid: b.kid })).rejects.toThrow();
    await expect(a.open({ ...s1, ct: s1.ct.replace(/^./, s1.ct[0] === "A" ? "B" : "A") })).rejects.toThrow();
    const other = await vaultProvider(new Uint8Array(32).fill(9))("tenant-a");
    await expect(other.open(s1)).rejects.toThrow();
  });
});
