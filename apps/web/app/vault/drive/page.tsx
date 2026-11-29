"use client";

import { useCallback, useState } from "react";
import { Logo } from "@/components/Logo";
import { tr, trn, useT } from "@/lib/i18n";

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
  const { t } = useT();
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);

  const choose = useCallback(async () => {
    setBusy(true);
    setStatus(tr("drive.opening"));
    try {
      await Promise.all([loadScript("https://accounts.google.com/gsi/client"), loadScript("https://apis.google.com/js/api.js")]);
      await new Promise<void>((r) => window.gapi!.load("picker", r));
      const token = await new Promise<string>((resolve, reject) => {
        const client = window.google!.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID,
          scope: SCOPE,
          callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error ?? tr("drive.cancelled")))),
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
        .setTitle(tr("drive.pickerTitle"))
        .setCallback((d) => {
          if (d.action === g.picker.Action.PICKED) {
            const docs = (d.docs ?? []).map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType }));
            setPicked((prev) => [...prev, ...docs.filter((x) => !prev.some((p) => p.id === x.id))]);
            setStatus(trn("drive.shared", docs.length));
            setBusy(false);
          } else if (d.action === g.picker.Action.CANCEL) {
            setStatus(tr("drive.nothing"));
            setBusy(false);
          }
        })
        .build()
        .setVisible(true);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : tr("drive.unreachable"));
      setBusy(false);
    }
  }, []);

  return (
    <main className="ob" id="main">
      <header className="ob-head">
        <a href="/" className="top-brand" aria-label={t("shell.home")}>
          <Logo />
        </a>
      </header>
      <div className="ob-main">
        <h1>{t("drive.title")}</h1>
        <p className="ob-lede">{t("drive.lede")}</p>
        <p className="ob-lede">{t("drive.account")}</p>
        <button type="button" className="btn btn-primary btn-md" onClick={choose} disabled={!CONFIGURED || busy} aria-busy={busy}>
          {busy ? t("drive.waiting") : t("drive.choose")}
        </button>
        <p role="status" aria-live="polite">
          {status || (CONFIGURED ? "" : t("drive.notSetUp"))}
        </p>
        {picked.length > 0 && (
          <ul aria-label={t("drive.list")}>
            {picked.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
