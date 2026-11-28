"use client";

import { useEffect, useState } from "react";
import type { ActivityItem } from "@archymedes/engine/activity";
import { ago, useEnt, useGet } from "@/lib/client";
import type { Nav } from "./Shell";

const DAY = 86_400_000;

/** "Since you last looked": what changed in the workspace since this person's previous visit. */
export function useLastSeen(): string {
  const { me } = useEnt();
  const key = `archymedes.seen.${me.id}`;
  const [since] = useState(() => {
    try {
      return window.localStorage.getItem(key) ?? new Date(Date.now() - DAY).toISOString();
    } catch {
      return new Date(Date.now() - DAY).toISOString();
    }
  });
  useEffect(() => {
    // This visit becomes the baseline for the next one.
    try {
      window.localStorage.setItem(key, new Date().toISOString());
    } catch {
      /* ignore */
    }
  }, [key]);
  return since;
}

export function SinceLastLooked({ nav, since }: { nav: Nav; since: string }) {
  const { data } = useGet<{ items: ActivityItem[] }>(`/activity?since=${encodeURIComponent(since)}`);
  if (!data) return null;
  if (!data.items.length) return <p className="note">Nothing new since you last looked, {ago(since)}.</p>;
  return (
    <ul className="feed" aria-label="Changes">
      {data.items.slice(0, 8).map((i, n) => (
        <li key={`${i.at}${n}`} className={`feed-${i.tone}`}>
          <span className="feed-dot" aria-hidden />
          <span className="feed-t">
            <b>{i.who}</b>{" "}
            {i.ref ? (
              <button type="button" className="link" onClick={() => (i.ref!.kind === "task" ? nav.openTask(i.ref!.id) : nav.openDecision(i.ref!.id))}>
                {i.text}
              </button>
            ) : (
              i.text
            )}
          </span>
          <span className="feed-at">{ago(i.at)}</span>
        </li>
      ))}
    </ul>
  );
}
