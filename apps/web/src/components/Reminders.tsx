"use client";

import { useEffect, useRef } from "react";
import type { TaskView } from "@archymedes/engine/api-types";
import { useGet } from "@/lib/client";
import { upcomingSchedule, vaultApi } from "@/lib/notify";
import type { VaultLink } from "./Agent";

/**
 * Keeps the vault's copy of the upcoming schedule current, so reminders go out while the OS is closed: on load
 * and after task changes (debounced), only when signed in with a linked vault, and only when something changed.
 * Also opens the task a notification was tapped for (?task=… on the URL, or a message from the service worker).
 */
export function useReminders(vault: VaultLink | null, openTask: (id: string) => void) {
  const linked = Boolean(vault?.linked);
  const { data } = useGet<{ tasks: TaskView[] }>(linked ? "/tasks" : null);
  const sent = useRef("");
  useEffect(() => {
    if (!linked || !data) return;
    const body = JSON.stringify({ tasks: upcomingSchedule(data.tasks, Date.now()) });
    if (body === sent.current) return;
    const id = setTimeout(() => {
      vaultApi("/api/vault/schedule", JSON.parse(body))
        .then(() => {
          sent.current = body;
        })
        .catch(() => undefined);
    }, 1_500);
    return () => clearTimeout(id);
  }, [linked, data]);

  const open = useRef(openTask);
  useEffect(() => {
    open.current = openTask;
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("task");
    if (id) {
      url.searchParams.delete("task");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      queueMicrotask(() => open.current(id));
    }
    const sw = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; taskId?: string } | null;
      if (d?.type === "open-task" && typeof d.taskId === "string") open.current(d.taskId);
    };
    sw?.addEventListener("message", onMessage);
    return () => sw?.removeEventListener("message", onMessage);
  }, []);
}
