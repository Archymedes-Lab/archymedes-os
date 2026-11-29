"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { usePref } from "@/lib/prefs";
import { tr } from "@/lib/i18n";

export interface Widget {
  id: string;
  title: string;
  aside?: ReactNode;
  /** Spans both columns. */
  wide?: boolean;
  className?: string;
  children: ReactNode;
}

interface Layout {
  order: string[];
  collapsed: string[];
}

/**
 * A board of panels each person arranges for themselves: drag a panel by its handle
 * (or focus the handle and use the arrow keys) and collapse what they don't need.
 * The layout is remembered in this browser.
 */
export function Widgets({ layoutKey, items }: { layoutKey: string; items: Widget[] }) {
  const [layout, setLayout] = usePref<Layout>(`layout.${layoutKey}`, { order: [], collapsed: [] });
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const ids = items.map((i) => i.id);
  const order = [...layout.order.filter((id) => ids.includes(id)), ...ids.filter((id) => !layout.order.includes(id))];
  const byId = new Map(items.map((i) => [i.id, i]));
  const move = (id: string, to: number) => {
    const next = order.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
    setLayout((l) => ({ ...l, order: next }));
    setAnnounce(`${byId.get(id)?.title} moved to position ${next.indexOf(id) + 1} of ${next.length}`);
  };
  const toggle = (id: string) => setLayout((l) => ({ ...l, collapsed: l.collapsed.includes(id) ? l.collapsed.filter((x) => x !== id) : [...l.collapsed, id] }));
  const custom = layout.order.length > 0 || layout.collapsed.length > 0;
  return (
    <>
      <div className="wgrid">
        {order.map((id, idx) => {
          const w = byId.get(id)!;
          const closed = layout.collapsed.includes(id);
          const hid = `wg-${layoutKey}-${id}`;
          return (
            <section
              key={id}
              className={`wg sec ${w.wide ? "wg-wide" : ""} ${w.className ?? ""} ${dragging === id ? "is-dragging" : ""} ${over === id && dragging !== id ? "is-over" : ""} ${closed ? "is-closed" : ""}`}
              aria-labelledby={hid}
              draggable={armed === id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", id);
                setDragging(id);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
                setArmed(null);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging && dragging !== id) move(dragging, order.indexOf(id));
                setOver(null);
              }}
            >
              <div className="sec-head wg-head">
                <button
                  type="button"
                  className="wg-grip"
                  aria-label={tr("widget.move", { title: w.title, n: idx + 1, total: order.length })}
                  title={tr("widget.drag")}
                  onPointerDown={() => setArmed(id)}
                  onPointerUp={() => setArmed(null)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      move(id, idx - 1);
                    }
                    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
                      e.preventDefault();
                      move(id, idx + 1);
                    }
                  }}
                >
                  <svg viewBox="0 0 12 18" aria-hidden="true">
                    {[3, 9].flatMap((x) => [3, 9, 15].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" />))}
                  </svg>
                </button>
                <h2 id={hid}>{w.title}</h2>
                {w.aside && !closed && <div className="sec-aside">{w.aside}</div>}
                <button type="button" className="wg-fold" aria-expanded={!closed} aria-controls={`${hid}-body`} aria-label={tr(closed ? "widget.show" : "widget.hide", { title: w.title })} onClick={() => toggle(id)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={closed ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6"} />
                  </svg>
                </button>
              </div>
              <div id={`${hid}-body`} className="wg-body" hidden={closed}>
                {w.children}
              </div>
            </section>
          );
        })}
      </div>
      <p className="wg-foot">
        <span className="sr-only" aria-live="polite">
          {announce}
        </span>
        {custom && (
          <button type="button" className="link" onClick={() => setLayout({ order: [], collapsed: [] })}>
            Reset layout
          </button>
        )}
      </p>
    </>
  );
}
