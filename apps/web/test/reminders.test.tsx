import { configure, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserBackend } from "@/lib/backend";
import { pushSupport, upcomingSchedule } from "@/lib/notify";
import { OsApp } from "@/components/Shell";
import { NotificationsSettings } from "@/components/NotificationsSettings";

configure({ asyncUtilTimeout: 10_000 });

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const input = { companyName: "Placeholder Co", businessModel: "services" as const, currency: "EUR", timezone: "UTC", fiscalYearStartMonth: 1, admin: { name: "Alex Admin", title: "" }, sampleData: true };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the schedule the OS sends to the vault", () => {
  const base = { key: "CMP-0001", title: "Call Acme", goalName: "Win Acme", doneWhen: ["Logged"], remindBefore: 15, estimateMinutes: null, timeLog: [] as { at: string; action: "start" | "pause" | "stop"; by: string }[] };
  const now = Date.parse("2026-12-02T00:00:00Z");
  it("the next 14 days of scheduled open tasks, plus running timers; nothing finished, nothing far away", () => {
    const items = upcomingSchedule(
      [
        { ...base, id: "a", status: "todo", scheduledAt: { at: "2026-12-02T14:30", tz: "Asia/Singapore" } },
        { ...base, id: "b", status: "done", scheduledAt: { at: "2026-12-02T14:30", tz: "Asia/Singapore" } },
        { ...base, id: "c", status: "todo", scheduledAt: { at: "2027-01-30T09:00", tz: "Europe/Berlin" } },
        { ...base, id: "d", status: "doing", scheduledAt: null, estimateMinutes: 30, timeLog: [{ at: "2026-12-01T23:50:00.000Z", action: "start", by: "u" }] },
        { ...base, id: "e", status: "todo", scheduledAt: null },
      ],
      now,
    );
    expect(items.map((i) => i.id)).toEqual(["a", "d"]);
    expect(items[0]).toMatchObject({ at: "2026-12-02T14:30", tz: "Asia/Singapore", remindBefore: 15, goal: "Win Acme", timer: null });
    expect(items[1]).toMatchObject({ at: null, estimateMinutes: 30, timer: { runningSince: "2026-12-01T23:50:00.000Z", elapsedMinutes: 0 } });
  });

  it("push support says the truth, including iPhone's home-screen rule", () => {
    const nav = (ua: string, extra: object = {}) => ({ userAgent: ua, platform: "", maxTouchPoints: 0, serviceWorker: {}, ...extra }) as unknown as Navigator;
    const win = (perm: NotificationPermission, standalone = false, push = true) => ({ matchMedia: () => ({ matches: standalone }), Notification: { permission: perm }, ...(push ? { PushManager: class {} } : {}) }) as unknown as Window & typeof globalThis;
    expect(pushSupport({ navigator: nav("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)"), window: win("default") })).toBe("ios-install");
    expect(pushSupport({ navigator: nav("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)"), window: win("default", true) })).toBe("default");
    expect(pushSupport({ navigator: nav("Mozilla/5.0 (X11; Linux)"), window: win("granted") })).toBe("granted");
    expect(pushSupport({ navigator: nav("Mozilla/5.0 (X11; Linux)"), window: win("denied") })).toBe("denied");
    expect(pushSupport({ navigator: nav("Mozilla/5.0 (X11; Linux)"), window: win("default", false, false) })).toBe("unsupported");
  });
});

describe("Settings → Notifications", () => {
  it("shows nothing without a vault service, and one plain line when signed out or unlinked", () => {
    const { container, rerender } = render(<NotificationsSettings link={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<NotificationsSettings link={{ linked: false, reason: "off" }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<NotificationsSettings link={{ linked: false, reason: "signed_out", signIn: "/auth/login?return=/app/" }} />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login?return=/app/");
    rerender(<NotificationsSettings link={{ linked: false, reason: "no_vault" }} />);
    expect(screen.getByText(/has none linked yet/)).toBeInTheDocument();
  });

  it("linked: settings, an honest device state, a test send, and Google Calendar not configured yet", async () => {
    const user = userEvent.setup();
    const posted: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") posted.push({ url, body: JSON.parse(String(init.body)) });
        if (url === "/api/vault/notify") return Response.json({ settings: { email: "chris@archymedes.xyz", timeZone: "Asia/Singapore", language: "en", quiet: { from: "21:00", to: "07:00" }, digest: "07:30", meetingLead: 60, timerNudges: true, channels: { email: true, push: false } }, devices: [], email: { configured: true }, push: { configured: false, publicKey: null } });
        if (url === "/api/vault/notify/settings") return Response.json({ email: "chris@archymedes.xyz", timeZone: "Europe/Berlin", language: "en", quiet: null, digest: "07:30", meetingLead: 60, timerNudges: true, channels: { email: true, push: false } });
        if (url === "/api/vault/notify/test") return Response.json({ email: { ok: true, status: 200 }, push: [] });
        if (url === "/api/vault/google") return Response.json({ configured: false, message: "Google Calendar is not configured on the vault yet." });
        return Response.json({}, { status: 404 });
      }),
    );
    render(<NotificationsSettings link={{ linked: true, vaultId: "archymedes", sources: [] }} />);
    expect(await screen.findByLabelText("Email")).toHaveValue("chris@archymedes.xyz");
    expect(screen.getByLabelText("Time zone")).toHaveValue("Asia/Singapore");
    expect(screen.getByText("Phone notifications are not configured on the vault yet.")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Time zone"));
    await user.type(screen.getByLabelText("Time zone"), "Europe/Berlin");
    await user.click(screen.getByLabelText("Quiet hours"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(posted.find((p) => p.url === "/api/vault/notify/settings")?.body).toMatchObject({ timeZone: "Europe/Berlin", quiet: null, digest: "07:30", channels: { email: true } });

    await user.click(screen.getByRole("button", { name: "Send a test notification" }));
    expect(await screen.findByText("Test sent: by email.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Connect Google Calendar" }));
    expect(await screen.findByText(/Google Calendar is not configured yet/)).toBeInTheDocument();
  });

  it("shows a connected calendar instead of the button", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ settings: { email: null, timeZone: "UTC", language: "en", quiet: null, digest: null, meetingLead: 60, timerNudges: true, channels: { email: false, push: false } }, devices: [], email: { configured: false }, push: { configured: true, publicKey: "BPub" } })));
    render(<NotificationsSettings link={{ linked: true, sources: [{ source: "calendar", lastSync: new Date().toISOString(), error: null }] }} />);
    expect(await screen.findByText(/^Connected, last synced/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect Google Calendar" })).not.toBeInTheDocument();
    expect(screen.getByText("Email sending is not configured on the vault yet.")).toBeInTheDocument();
  });
});

describe("timer and schedule in the task sheet", { timeout: 90_000 }, () => {
  it("estimate, start, the top-bar chip, pause and resume; a scheduled time shown with its zone", async () => {
    const user = userEvent.setup();
    const backend = browserBackend(memory(), () => new Date().toISOString());
    await backend.createWorkspace(input);
    window.location.hash = "compass";
    render(<OsApp backend={backend} />);
    await user.click(await screen.findByRole("button", { name: "New task" }));
    const dialog = await screen.findByRole("dialog", { name: "New task" });
    await user.type(within(dialog).getByRole("textbox", { name: "Task" }), "Write the pilot memo");
    await user.click(within(dialog).getByRole("button", { name: "Add task" }));
    const sheet = await screen.findByRole("dialog", { name: /Write the pilot memo/ });

    expect(within(sheet).getByText("No estimate")).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText("Estimate in minutes"), "45");
    await user.click(within(sheet).getByRole("button", { name: "Save estimate" }));
    expect(await within(sheet).findByText("Estimate 45 min")).toBeInTheDocument();

    await user.click(within(sheet).getByRole("button", { name: "Start" }));
    expect(await within(sheet).findByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(within(sheet).getByText(/^On track to finish ~\d{2}:\d{2}/)).toBeInTheDocument();
    expect(within(sheet).getByRole("progressbar", { name: "Time against the estimate" })).toHaveAttribute("aria-valuemax", "45");
    expect(within(sheet).getByText(/^Timer running: 0 minutes of 45\.$/)).toBeInTheDocument();
    expect(within(sheet).queryByLabelText("Estimate in minutes")).not.toBeInTheDocument(); // locked once started
    // The top bar sits behind the open sheet (aria-hidden while it is open).
    expect(screen.getByRole("button", { name: /^Timer running on CMP-\d{4} Write the pilot memo/, hidden: true })).toBeInTheDocument();

    await user.click(within(sheet).getByRole("button", { name: "Pause" }));
    expect(await within(sheet).findByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Timer running on/, hidden: true })).not.toBeInTheDocument();

    await user.type(within(sheet).getByLabelText("Date"), "2026-12-02");
    await user.type(within(sheet).getByLabelText("Time of day"), "14:30");
    await user.clear(within(sheet).getByLabelText("Time zone"));
    await user.type(within(sheet).getByLabelText("Time zone"), "Asia/Singapore");
    await user.click(within(sheet).getByRole("button", { name: "Schedule" }));
    expect((await within(sheet).findAllByText(/^Wed,? 2 Dec, 14:30 \(Singapore\)$/)).length).toBeGreaterThan(0);
  });
});
