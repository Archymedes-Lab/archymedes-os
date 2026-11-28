"use client";

import { useState } from "react";

const SLIDES = [
  {
    key: "orion",
    name: "Orion",
    title: "Decide with the odds in view",
    img: "/img/generated/tower.webp",
    specs: [
      ["Recommends", "π* = argmax P(Win | π, E)"],
      ["Always compares with", "Doing nothing"],
    ],
    href: "#math",
  },
  {
    key: "compass",
    name: "Compass",
    title: "Execution with proof",
    img: "/img/generated/corridor.webp",
    specs: [
      ["Every task has", "Owner · done-when · date"],
      ["Ranked by", "Impact × confidence × advantage"],
    ],
    href: "#loop",
  },
  {
    key: "aftermath",
    name: "Aftermath",
    title: "Every result teaches the next forecast",
    img: "/img/generated/stairs.webp",
    specs: [
      ["Measures", "Forecast vs. what happened"],
      ["Builds", "Your track record, adjusted live"],
    ],
    href: "#moat",
  },
] as const;

/** Orion, Compass and Aftermath, one at a time, with the figures that define each. */
export function FeatureCarousel() {
  const [i, setI] = useState(0);
  const s = SLIDES[i];
  const go = (d: number) => setI((i + d + SLIDES.length) % SLIDES.length);
  return (
    <article className="bt-card bt-feature" aria-roledescription="carousel" aria-label="What Archymedes OS does">
      {/* Each slide's photo is decorative: the words carry the meaning. */}
      <img key={s.img} className="bt-feature-img" src={s.img} alt="" loading="lazy" decoding="async" />
      <div className="bt-arrows">
        <button type="button" className="bt-arrow" onClick={() => go(-1)} aria-label="Previous feature">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <button type="button" className="bt-arrow" onClick={() => go(1)} aria-label="Next feature">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      <div className="bt-feature-body" aria-live="polite">
        <p className="bt-mono">
          {String(i + 1).padStart(2, "0")} / {String(SLIDES.length).padStart(2, "0")} · {s.name}
        </p>
        <h2 className="bt-feature-title">{s.title}</h2>
        <dl className="bt-specs">
          {s.specs.map(([k, v]) => (
            <div key={k}>
              <dt className="bt-mono">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <a className="bt-more" href={s.href}>
          Know more <span aria-hidden="true">→</span>
        </a>
      </div>
    </article>
  );
}
