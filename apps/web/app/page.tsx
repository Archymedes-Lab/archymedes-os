import { SITE } from "@/lib/site";
import { FeatureCarousel } from "@/components/FeatureCarousel";
import { LoopDemo } from "@/components/LoopDemo";
import { Logo } from "@/components/Logo";

const TICKER = ["Subscription software", "Professional services", "Retail & commerce", "CSV imports", "Google Sheets", "Stripe", "Board packs", "Audit trail"];
const MODULES = [
  { name: "Today", img: "/img/generated/skyline.webp" },
  { name: "Aftermath", img: "/img/generated/ascent.webp" },
  { name: "Decisions", img: "/img/generated/glass.webp" },
  { name: "Advantages", img: "/img/generated/arches.webp" },
];

const STEPS = [
  { n: "01", tool: "Orion", title: "Good decisions", body: "Compare options — always including doing nothing — against one measurable goal. Record what you expect before you act." },
  { n: "02", tool: "Compass", title: "Effective execution", body: "Every piece of work gets an owner, done-when criteria and a date. Blockers are visible. Delivery is proved, not claimed." },
  { n: "03", tool: "Learning", title: "Continuous learning", body: "Compare what happened with the forecast. Keep the lesson. The next decision starts smarter." },
];

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${SITE}/#org`, name: "Archymedes", url: SITE, logo: `${SITE}/icon-512.png` },
    {
      "@type": "SoftwareApplication",
      name: "Archymedes OS",
      url: SITE,
      image: `${SITE}/og.jpg`,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      description: "Set a measurable goal, compare options in Orion, execute with Compass, and learn from every result.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@id": `${SITE}/#org` },
    },
    { "@type": "WebSite", name: "Archymedes OS", url: SITE, publisher: { "@id": `${SITE}/#org` } },
  ],
};

export default function Home() {
  return (
    <div className="lp">
      {/* Structured data: a data block, not executed, so the CSP does not apply. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD).replace(/</g, "\\u003c") }} />
      <main id="main">
        <section className="bento" aria-labelledby="h">
          <div className="bt-col">
            <article className="bt-card bt-hero">
              <img className="bt-bg" src="/img/generated/road.webp" alt="" fetchPriority="high" decoding="async" />
              <div className="bt-hero-body">
                <h1 id="h">Make measurable progress on your goals.</h1>
                <p>Decide with Orion. Execute with Compass. Learn from every result.</p>
              </div>
            </article>
            <FeatureCarousel />
          </div>

          <div className="bt-col">
            <header className="bt-nav">
              <a href="/" className="bt-logo" aria-label="Archymedes home">
                <Logo />
              </a>
              <nav aria-label="Sections" className="bt-seg">
                <a href="#loop">How it works</a>
                <a href="#math">The math</a>
              </nav>
              <a className="bt-start" href="/app/">
                Start now
              </a>
            </header>
            <article className="bt-card bt-word">
              <img className="bt-bg" src="/img/generated/facade.webp" alt="" decoding="async" />
              <span className="bt-corner bt-corner-tl" aria-hidden="true" />
              <span className="bt-corner bt-corner-br" aria-hidden="true" />
              {/* The oversized word is decoration; the sentence under it says the same for everyone. */}
              <svg className="bt-word-svg" viewBox="0 0 600 140" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
                <text x="0" y="108">
                  Decide.
                </text>
              </svg>
              <p className="bt-word-cap">Compare every option with doing nothing, and record the forecast before you act.</p>
            </article>
            <article className="bt-card bt-soon">
              <img className="bt-bg" src="/img/generated/ridge.webp" alt="" loading="lazy" decoding="async" />
              <div className="bt-soon-body">
                <p className="bt-mono">Coming soon</p>
                <h2>Team workspaces</h2>
                <p>Sign in, invite your team and share one workspace. Today it runs free in your browser, no account needed.</p>
              </div>
            </article>
          </div>

          <div className="bt-col">
            <article className="bt-card bt-list">
              <p className="bt-chip">For every team with a goal</p>
              <ul className="bt-big-list">
                <li>Founders &amp; CEOs</li>
                <li>Growth &amp; sales</li>
                <li>Finance</li>
                <li>Operations</li>
                <li>Boards &amp; investors</li>
              </ul>
              <div className="bt-ticker">
                <span className="bt-mono bt-ticker-k">And more</span>
                <div className="bt-ticker-track">
                  <ul className="bt-ticker-run">
                    {TICKER.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                  <ul className="bt-ticker-run" aria-hidden="true">
                    {TICKER.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
            <article className="bt-card bt-white">
              <ul className="bt-thumbs" aria-label="Inside the app">
                {MODULES.map((m) => (
                  <li key={m.name}>
                    <img src={m.img} alt="" loading="lazy" decoding="async" />
                    <span>{m.name}</span>
                  </li>
                ))}
              </ul>
              <a className="bt-cta" href="/app/">
                Start your first cycle
              </a>
            </article>
          </div>
        </section>

        <section className="lp-formula" id="loop" aria-labelledby="f">
          <h2 id="f" className="lp-eq">
            Winning <span>=</span> Good decisions <span>×</span> Effective execution <span>×</span> Continuous learning
          </h2>
          <div className="lp-split">
            <p className="lp-big">The multiplication is the point. A weak link limits the whole loop — so the app measures all three and shows you which one to fix.</p>
            <LoopDemo />
          </div>
        </section>

        <section className="lp-steps" aria-label="The loop">
          {STEPS.map((s) => (
            <article key={s.n}>
              <span className="lp-n">{s.n}</span>
              <span className="lp-tool">{s.tool}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </article>
          ))}
        </section>

        <section className="lp-math" id="math" aria-labelledby="m">
          <h2 id="m">The math</h2>
          <div className="lp-math-grid">
            <div>
              <p className="eq">
                P(Win | X) = f(x<sub>1</sub>, …, x<sub>n</sub>)
              </p>
              <p>Win is a measurable outcome by a deadline. X is everything that influences it. Each goal shows this chance, live.</p>
            </div>
            <div>
              <p className="eq">
                π* = argmax<sub>π ∈ Π</sub> P(Win | π, E)
              </p>
              <p>Orion recommends the option most likely to meet the goal, given the evidence — doing nothing included.</p>
            </div>
            <div>
              <p className="eq">P(D ∩ A ∩ L) = P(D) · P(A | D) · P(L | D, A)</p>
              <p>Loop strength, measured from your own history: decided well, then delivered, then learned from.</p>
            </div>
          </div>
        </section>

        <section className="lp-moat" id="moat" aria-labelledby="a">
          <h2 id="a">Advantage compounds.</h2>
          <p className="lp-big">Each cycle should leave something behind that is valuable and hard to copy: customer trust, a deeper integration, better decision data. The app asks for it, tracks it, and ranks work that builds it higher.</p>
          <ul className="lp-kinds">
            <li>Customer trust</li>
            <li>Deeper integrations</li>
            <li>Better decision data</li>
            <li>Repeatable process</li>
            <li>Proprietary data</li>
          </ul>
        </section>

        <section className="lp-bring" aria-labelledby="b">
          <h2 id="b">Bring what you have</h2>
          <ul className="lp-list">
            <li>
              <b>CSV</b> Billing, CRM, orders, accounting. Columns matched automatically.
            </li>
            <li>
              <b>Google Sheets</b> Any published sheet or CSV link, synced on demand.
            </li>
            <li>
              <b>Documents</b> Board packs, plans, research — attached to goals, decisions and tasks.
            </li>
            <li>
              <b>Stripe</b> Paid invoices, with team workspaces.
            </li>
          </ul>
        </section>

        <section className="lp-end" aria-labelledby="e">
          <h2 id="e">Start your first cycle in two minutes.</h2>
          <a className="btn btn-primary btn-lg" href="/app/">
            Start now
          </a>
        </section>
      </main>
      <footer className="lp-foot">
        <span>Archymedes OS · open source, Apache-2.0</span>
        <span className="lp-foot-links">
          <a href="/img/credits.txt">Image credits</a>
          <a href="https://github.com/Archymedes-Lab/archymedes-os">Source</a>
        </span>
      </footer>
    </div>
  );
}
