"use client";

import { useCallback, useEffect, useState } from "react";

const EVENT = "archymedes:pref";

/** A per-viewer UI preference (layout, collapsed panels), kept in this browser and shared live between components. Never workspace data. */
export function usePref<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const k = `archymedes.ui.${key}`;
  // The app renders on the client only, so the saved value is read before the first paint.
  const [v, setV] = useState<T>(() => read(k, initial));
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; value: unknown }>).detail;
      if (d?.key === k) setV(d.value as T);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [k]);
  const set = useCallback(
    (next: T | ((p: T) => T)) =>
      setV((prev) => {
        const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(k, JSON.stringify(val));
        } catch {
          /* private mode or blocked storage: the change still applies for this visit */
        }
        queueMicrotask(() => window.dispatchEvent(new CustomEvent(EVENT, { detail: { key: k, value: val } })));
        return val;
      }),
    [k],
  );
  return [v, set];
}

function read<T>(k: string, initial: T): T {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(k);
    return raw === null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
}
