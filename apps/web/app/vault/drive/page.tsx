"use client";

import { useCallback, useState } from "react";
import { Logo } from "@/components/Logo";

/**
 * Drive file picker for the Context Vault (architecture §6, stage 2). The vault reads Drive with `drive.file`:
 * only the files a person picks here (or that the vault created), never their whole Drive. Picking happens in
 * Google's own Picker, signed in with the same OAuth client the vault uses, so the files become readable to the
 * vault's server-side token; the vault's next sync (at most 15 minutes) reads them.
 *
 * Build-time settings (public by design: they identify the app, they grant nothing):
 *   NEXT_PUBLIC_GOOGLE_CLIENT_ID  the vault's OAuth client id
 *   NEXT_PUBLIC_GOOGLE_API_KEY    a browser key restricted to the Picker API and this origin
 *   NEXT_PUBLIC_GOOGLE_APP_ID     the Google Cloud project number (ties picks to the vault's app)
 */

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "";
const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_API_KEY ?? "";
const APP_ID = process.env.NEXT_PUBLIC_GOOGLE_APP_ID ?? "";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const CONFIGURED = Boolean(CLIENT_ID && API_KEY && APP_ID);

type Picked = { id: string; name: string; mimeType: string };

/* Minimal typings for the two Google scripts this page loads. */
type TokenClient = { requestAccessToken(o?: { prompt?: string }): void };
type GoogleGlobal = {
  accounts: { oauth2: { initTokenClient(o: { client_id: string; scope: string; callback: (r: { access_token?: string; error?: string }) => void }): TokenClient } };
  picker: {
    DocsView: new () => { setIncludeFolders(b: boolean): unknown; setSelectFolderEnabled(b: boolean): unknown };
    PickerBuilder: new () => PickerBuilder;
    Feature: { MULTISELECT_ENABLED: string };
    Action: { PICKED: string; CANCEL: string };
  };
};
type PickerBuilder = {
  setAppId(id: string): PickerBuilder;
  setOAuthToken(t: string): PickerBuilder;
  setDeveloperKey(k: string): PickerBuilder;
  addView(v: unknown): PickerBuilder;
  enableFeature(f: string): PickerBuilder;
  setTitle(t: string): PickerBuilder;
  setCallback(cb: (d: { action: string; docs?: { id: string; name: string; mimeType: string }[] }) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void };
};
declare global {
  interface Window {
    google?: GoogleGlobal;
    gapi?: { load(name: string, cb: () => void): void };
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(s);
  });
}

export default function VaultDrivePage() {
  const [status, setStatus] = useState(CONFIGURED ? "" : "Drive picking is not set up yet: the vault's Google OAuth client still needs to be created.");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);

  const choose = useCallback(async () => {
    setBusy(true);
    setStatus("Opening Google…");
    try {
      await Promise.all([loadScript("https://accounts.google.com/gsi/client"), loadScript("https://apis.google.com/js/api.js")]);
      await new Promise<void>((r) => window.gapi!.load("picker", r));
      const token = await new Promise<string>((resolve, reject) => {
        const client = window.google!.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID,
          scope: SCOPE,
          callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error ?? "Google sign-in was cancelled."))),
        });
        client.requestAccessToken({ prompt: "" });
      });
      const g = window.google!;
      const view = new g.picker.DocsView();
      view.setIncludeFolders(true);
      view.setSelectFolderEnabled(false);
      new g.picker.PickerBuilder()
        .setAppId(APP_ID)
        .setOAuthToken(token)
        .setDeveloperKey(API_KEY)
        .addView(view)
        .enableFeature(g.picker.Feature.MULTISELECT_ENABLED)
        .setTitle("Choose files your vault may read")
        .setCallback((d) => {
          if (d.action === g.picker.Action.PICKED) {
            const docs = (d.docs ?? []).map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType }));
            setPicked((prev) => [...prev, ...docs.filter((x) => !prev.some((p) => p.id === x.id))]);
            setStatus(`${docs.length} file${docs.length === 1 ? "" : "s"} shared with your vault. It reads them on its next sync, within 15 minutes.`);
            setBusy(false);
          } else if (d.action === g.picker.Action.CANCEL) {
            setStatus("Nothing was chosen.");
            setBusy(false);
          }
        })
        .build()
        .setVisible(true);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Google could not be reached.");
      setBusy(false);
    }
  }, []);

  return (
    <main className="ob" id="main">
      <header className="ob-head">
        <a href="/" className="top-brand" aria-label="Archymedes home">
          <Logo />
        </a>
      </header>
      <div className="ob-main">
        <h1>Choose Drive files for your vault</h1>
        <p className="ob-lede">
          Your vault never sees your whole Drive. It reads only the files you choose here. Files owned by someone
          else are marked as outside content, and an AI assistant sees them only if you allowed outside content
          in its access.
        </p>
        <p className="ob-lede">Use the same Google account you connected to your vault.</p>
        <button type="button" className="btn btn-primary btn-md" onClick={choose} disabled={!CONFIGURED || busy} aria-busy={busy}>
          {busy ? "Waiting for Google…" : "Choose files"}
        </button>
        <p role="status" aria-live="polite">
          {status}
        </p>
        {picked.length > 0 && (
          <ul aria-label="Files shared with your vault">
            {picked.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
