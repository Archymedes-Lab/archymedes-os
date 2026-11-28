import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import manifest from "../app/manifest";
import { metadata as appMeta } from "../app/app/layout";
import { metadata as joinMeta } from "../app/join/layout";
import { metadata as notFoundMeta } from "../app/not-found";
import { SITE } from "../src/lib/site";
import { runCommand } from "../src/lib/commands";
import { usePref } from "../src/lib/prefs";
import { useSpeech } from "../src/lib/speech";

describe("SEO", () => {
  it("lets search engines index the landing page only, and points them at the sitemap", () => {
    const r = robots();
    expect(r.rules).toEqual([{ userAgent: "*", allow: "/", disallow: ["/app/", "/join/", "/design/", "/v1/"] }]);
    expect(r.sitemap).toBe(`${SITE}/sitemap.xml`);
    expect(sitemap().map((u) => u.url)).toEqual([`${SITE}/`]);
    for (const m of [appMeta, joinMeta, notFoundMeta]) expect(m.robots).toMatchObject({ index: false });
  });
  it("installs as an app with proper and maskable icons", () => {
    const m = manifest();
    expect(m).toMatchObject({ name: "Archymedes OS", start_url: "/app/", display: "standalone", theme_color: "#0b111b" });
    expect(m.icons?.map((i) => i.purpose ?? "any")).toEqual(expect.arrayContaining(["any", "maskable"]));
  });
});

describe("commands run through the same API as the buttons", () => {
  it("maps each command to its request and says what to open next", async () => {
    const call = vi.fn(async (_m: string, path: string) => (path === "/tasks" && _m === "GET" ? { tasks: [{ id: "t1", blockers: [{ id: "b1", resolvedAt: null }, { id: "b2", resolvedAt: "x" }] }] } : { task: { id: "t9", key: "CMP-0009" } })) as never;
    expect(await runCommand(call, { kind: "create", title: "Call renewals", ownerId: "m1", dueAt: "2026-11-27T00:00:00.000Z", impact: 4, goalId: null, effortDays: null })).toMatchObject({ openTask: "t9", message: "Added CMP-0009" });
    expect((call as unknown as ReturnType<typeof vi.fn>).mock.calls[0]).toEqual(["POST", "/tasks", { title: "Call renewals", ownerId: "m1", dueAt: "2026-11-27", impact: 4 }]);
    await runCommand(call, { kind: "unblock", taskId: "t1" });
    expect((call as unknown as ReturnType<typeof vi.fn>).mock.calls.slice(-1)[0]).toEqual(["POST", "/tasks/t1/blockers/b1/resolve", {}]);
    expect(await runCommand(call, { kind: "go", page: "compass" })).toEqual({ go: "compass", message: "" });
    expect(await runCommand(call, { kind: "note", taskId: "t1", text: "x" })).toMatchObject({ openTask: "t1" });
    for (const c of [
      { kind: "status", taskId: "t1", status: "doing" },
      { kind: "done", taskId: "t1", evidence: "live" },
      { kind: "block", taskId: "t1", text: "legal" },
      { kind: "assign", taskId: "t1", ownerId: "m2" },
      { kind: "due", taskId: "t1", dueAt: "2026-12-01T00:00:00.000Z" },
      { kind: "drop", taskId: "t1", reason: "dup" },
      { kind: "impact", taskId: "t1", impact: 5 },
      { kind: "open", taskId: "t1" },
      { kind: "syncContext" },
    ] as const)
      expect((await runCommand(call, c)).message).toBeTypeOf("string");
  });
});

describe("per-viewer preferences", () => {
  it("are remembered in this browser and survive a remount", () => {
    const a = renderHook(() => usePref("test-pref", 1));
    act(() => a.result.current[1]((n) => n + 1));
    expect(a.result.current[0]).toBe(2);
    expect(renderHook(() => usePref("test-pref", 1)).result.current[0]).toBe(2);
  });
});

describe("speech", () => {
  it("says it is unsupported when the browser has no recognizer", () => {
    expect(renderHook(() => useSpeech(() => undefined)).result.current.supported).toBe(false);
  });
  it("hands the final transcript over and stops listening at the end", () => {
    let inst: { onresult: (e: unknown) => void; onend: () => void } | null = null;
    class Fake {
      lang = "";
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror = null;
      onend: (() => void) | null = null;
      constructor() {
        inst = this as never;
      }
      start() {}
      stop() {}
    }
    (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = Fake;
    const heard = vi.fn();
    const h = renderHook(() => useSpeech(heard));
    expect(h.result.current.supported).toBe(true);
    act(() => h.result.current.start());
    expect(h.result.current.listening).toBe(true);
    act(() => inst!.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: " start CMP 4 " } }] }));
    expect(heard).toHaveBeenCalledWith("start CMP 4");
    act(() => inst!.onend());
    expect(h.result.current.listening).toBe(false);
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  });
});
