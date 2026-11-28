import type { Metadata } from "next";
import { Logo } from "@/components/Logo";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <main className="ob" id="main">
      <header className="ob-head">
        <a href="/" className="top-brand" aria-label="Archymedes home">
          <Logo />
        </a>
      </header>
      <div className="ob-main">
        <h1>Page not found</h1>
        <p className="ob-lede">This address does not lead anywhere in Archymedes OS.</p>
        <div className="actions">
          <a className="btn btn-primary btn-md" href="/app/">
            Open the app
          </a>
          <a className="btn btn-secondary btn-md" href="/">
            Home
          </a>
        </div>
      </div>
    </main>
  );
}
