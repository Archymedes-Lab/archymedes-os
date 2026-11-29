import type { TaskView } from "@archymedes/engine/api-types";
import { localTimeZone, scheduledInstant } from "@archymedes/engine/schedule";
import { timerState } from "@archymedes/engine/timer";

/**
 * Reminders, browser side: what the OS tells the vault about its upcoming schedule, and what this device can do
 * about push notifications. Pure helpers here; the React parts live in components/Reminders.tsx and
 * components/NotificationsSettings.tsx.
 */

export const WINDOW_DAYS = 14;
const DAY = 86_400_000;

export interface ScheduleItem {
  id: string;
  key: string;
  title: string;
  at: string | null;
  tz: string;
  remindBefore: number;
  status: TaskView["status"];
  goal: string | null;
  doneWhen: string[];
  estimateMinutes: number | null;
  timer: { runningSince: string | null; elapsedMinutes: number } | null;
}

/**
 * The next 14 days of scheduled tasks (from a day ago, so a reminder just due is not lost), plus any task whose
 * timer runs. Finished or dropped tasks are simply absent: the vault turns absences into deletions.
 */
export function upcomingSchedule(tasks: Pick<TaskView, "id" | "key" | "title" | "status" | "scheduledAt" | "remindBefore" | "goalName" | "doneWhen" | "estimateMinutes" | "timeLog">[], nowMs: number): ScheduleItem[] {
  const out: ScheduleItem[] = [];
  for (const t of tasks) {
    if (t.status === "done" || t.status === "dropped") continue;
    const st = timerState(t.timeLog, nowMs);
    let at: string | null = null;
    let tz = localTimeZone();
    if (t.scheduledAt) {
      const when = scheduledInstant(t.scheduledAt);
      if (when >= nowMs - DAY && when <= nowMs + WINDOW_DAYS * DAY) ({ at, tz } = t.scheduledAt);
    }
    if (!at && !st.running) continue;
    out.push({
      id: t.id,
      key: t.key,
      title: t.title.slice(0, 200),
      at,
      tz,
      remindBefore: t.remindBefore ?? 30,
      status: t.status,
      goal: t.goalName ?? null,
      doneWhen: t.doneWhen.slice(0, 5),
      estimateMinutes: t.estimateMinutes ?? null,
      timer: st.started ? { runningSince: st.since, elapsedMinutes: Math.round(st.loggedMinutes * 10) / 10 } : null,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export type PushSupport = "unsupported" | "ios-install" | "denied" | "default" | "granted";

/** What this device can do, so the button says the truth: iOS only pushes to a web app on the home screen. */
export function pushSupport(env: { navigator?: Navigator; window?: Window & typeof globalThis } = typeof window === "undefined" ? {} : { navigator, window }): PushSupport {
  const nav = env.navigator;
  const win = env.window;
  if (!nav || !win) return "unsupported";
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1);
  const standalone = Boolean((nav as Navigator & { standalone?: boolean }).standalone) || Boolean(win.matchMedia?.("(display-mode: standalone)").matches);
  if (ios && !standalone) return "ios-install";
  if (!("serviceWorker" in nav) || !("PushManager" in win) || !("Notification" in win)) return "unsupported";
  const p = win.Notification.permission;
  return p === "granted" ? "granted" : p === "denied" ? "denied" : "default";
}

export function urlB64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = b64.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

/** Registers /sw.js (scope "/") and subscribes this device with the vault's VAPID key. */
export async function subscribeDevice(publicKey: string): Promise<PushSubscriptionJSON> {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked for this site. Allow them in the browser's site settings, then try again." : "Notifications were not allowed.");
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(publicKey) }));
  return sub.toJSON();
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** A short device label: "iPhone", "Android", "Mac", "Windows"… */
export function deviceLabel(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return "This device";
}

export interface NotifyView {
  settings: { email: string | null; timeZone: string; language: string; quiet: { from: string; to: string } | null; digest: string | null; meetingLead: number; timerNudges: boolean; channels: { email: boolean; push: boolean } };
  devices: { deviceId: string; label: string; addedAt: string }[];
  email: { configured: boolean };
  push: { configured: boolean; publicKey: string | null };
}

/** The OS bridge to the vault, same-origin with the CSRF header. Throws with the server's message. */
export async function vaultApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? { credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Archymedes": "1" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => null)) as (T & { error?: { message?: string } | string }) | null;
  if (!r.ok) throw new Error((typeof j?.error === "string" ? j.error : j?.error?.message) ?? `The vault answered ${r.status}.`);
  return j as T;
}
