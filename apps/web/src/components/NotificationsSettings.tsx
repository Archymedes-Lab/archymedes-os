"use client";

import { useEffect, useState } from "react";
import { localTimeZone, validTimeZone } from "@archymedes/engine/schedule";
import { ago } from "@/lib/client";
import { currentSubscription, deviceLabel, pushSupport, subscribeDevice, vaultApi, type NotifyView, type PushSupport } from "@/lib/notify";
import { useVaultLink, type VaultLink } from "./Agent";
import { Button, ErrorLine, Field, Section } from "./ui";

/**
 * Settings → Notifications: reminders for scheduled tasks and meetings by email and on this device, sent by the
 * Context Vault (so they arrive while the OS is closed), and the Google Calendar connection they read from.
 * Shown to a signed-in person whose vault is linked; everything else gets one plain line saying what is missing.
 */
export function NotificationsSettings({ link: injected }: { link?: VaultLink | null }) {
  const own = useVaultLink(injected === undefined);
  const link = injected === undefined ? own : injected;
  if (!link || link.reason === "off") return null;
  if (!link.linked) {
    return (
      <Section title="Notifications">
        <p className="note">
          {link.reason === "signed_out" ? (
            <>
              Reminders for scheduled tasks and meetings come from your Context Vault. <a href={link.signIn ?? "/auth/login?return=/app/"}>Sign in</a> to turn them on.
            </>
          ) : (
            "Reminders come from your Context Vault, and this account has none linked yet."
          )}
        </p>
      </Section>
    );
  }
  return <Linked link={link} />;
}

type Hhmm = string;

function Linked({ link }: { link: VaultLink }) {
  const [view, setView] = useState<NotifyView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ email: string; emailOn: boolean; timeZone: string; quietOn: boolean; quietFrom: Hhmm; quietTo: Hhmm; digestOn: boolean; digest: Hhmm; nudges: boolean } | null>(null);
  const [support, setSupport] = useState<PushSupport>("unsupported");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [google, setGoogle] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    vaultApi<NotifyView>("/api/vault/notify")
      .then((v) => {
        if (!live) return;
        setView(v);
        const s = v.settings;
        setDraft({ email: s.email ?? "", emailOn: s.channels.email, timeZone: s.timeZone === "UTC" && !s.email ? localTimeZone() : s.timeZone, quietOn: Boolean(s.quiet), quietFrom: s.quiet?.from ?? "21:00", quietTo: s.quiet?.to ?? "07:00", digestOn: Boolean(s.digest), digest: s.digest ?? "07:30", nudges: s.timerNudges });
      })
      .catch((e: unknown) => live && setLoadError(e instanceof Error ? e.message : String(e)));
    void currentSubscription().then((s) => live && setEndpoint(s?.endpoint ?? null));
    Promise.resolve().then(() => {
      if (!live) return;
      setSupport(pushSupport());
      if (new URL(window.location.href).searchParams.get("connected") === "google") setGoogle("Google Calendar is connected. Meetings sync every 15 minutes.");
    });
    return () => {
      live = false;
    };
  }, []);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    act(async () => {
      if (!draft) return;
      if (!validTimeZone(draft.timeZone)) throw new Error("Pick a time zone from the list, e.g. Europe/Berlin.");
      const settings = await vaultApi<NotifyView["settings"]>("/api/vault/notify/settings", {
        email: draft.email.trim() || null,
        timeZone: draft.timeZone,
        quiet: draft.quietOn ? { from: draft.quietFrom, to: draft.quietTo } : null,
        digest: draft.digestOn ? draft.digest : null,
        timerNudges: draft.nudges,
        channels: { email: draft.emailOn && Boolean(draft.email.trim()) },
      });
      setView((v) => (v ? { ...v, settings } : v));
      setNotice("Saved.");
    });

  const registered = Boolean(endpoint && view);
  const enableDevice = () =>
    act(async () => {
      if (!view?.push.publicKey) throw new Error("Phone notifications are not configured on the vault yet.");
      const sub = await subscribeDevice(view.push.publicKey);
      await vaultApi("/api/vault/notify/push", { subscription: sub, label: deviceLabel(navigator.userAgent) });
      setEndpoint(sub.endpoint ?? null);
      setSupport(pushSupport());
      setView(await vaultApi<NotifyView>("/api/vault/notify"));
      setNotice("This device will get reminders.");
    });
  const disableDevice = () =>
    act(async () => {
      const sub = await currentSubscription();
      if (sub) {
        const mine = await deviceIdOf(sub.endpoint);
        if (mine) await vaultApi("/api/vault/notify/push/remove", { deviceId: mine });
        await sub.unsubscribe();
      }
      setEndpoint(null);
      setView(await vaultApi<NotifyView>("/api/vault/notify"));
      setNotice("This device will no longer get reminders.");
    });
  const test = () =>
    act(async () => {
      const r = await vaultApi<{ email: { ok: boolean } | null; push: { ok: boolean }[] }>("/api/vault/notify/test", {});
      const parts = [r.email ? (r.email.ok ? "by email" : "email failed") : null, r.push.length ? `${r.push.filter((x) => x.ok).length} of ${r.push.length} device${r.push.length === 1 ? "" : "s"}` : null].filter(Boolean);
      setNotice(`Test sent: ${parts.join(", ")}.`);
    });
  const connectGoogle = () =>
    act(async () => {
      const r = await vaultApi<{ configured: boolean; url?: string; message?: string }>("/api/vault/google", {});
      if (r.configured && r.url) window.location.assign(r.url);
      else setGoogle("Google Calendar is not configured yet: the vault's operator still has to add a Google OAuth client. Nothing to do on your side.");
    });

  const calendar = link.sources?.find((s) => s.source === "calendar");
  return (
    <Section title="Notifications" aside={<span className="muted">from your vault</span>}>
      {loadError && <ErrorLine error={loadError} />}
      {!view || !draft ? (
        !loadError && <p className="note">Loading…</p>
      ) : (
        <>
          <p className="note">Reminders before scheduled tasks and meetings, each with a short brief, and a morning digest. They arrive while the OS is closed.</p>
          <form
            className="form"
            aria-label="Notification settings"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field label="Email" htmlFor="nt-email" hint={view.email.configured ? undefined : "Email sending is not configured on the vault yet."}>
              <input id="nt-email" className="input" type="email" autoComplete="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            </Field>
            <label className="check-line">
              <input type="checkbox" checked={draft.emailOn} onChange={(e) => setDraft({ ...draft, emailOn: e.target.checked })} /> Send reminders by email
            </label>
            <Field label="Time zone" htmlFor="nt-tz" hint="Digest times and quiet hours use this clock.">
              <input id="nt-tz" className="input" list="nt-zones" value={draft.timeZone} onChange={(e) => setDraft({ ...draft, timeZone: e.target.value })} autoComplete="off" />
              <datalist id="nt-zones">
                {((Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.("timeZone") ?? []).map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </Field>
            <label className="check-line">
              <input type="checkbox" checked={draft.quietOn} onChange={(e) => setDraft({ ...draft, quietOn: e.target.checked })} /> Quiet hours
            </label>
            {draft.quietOn && (
              <div className="grid-2">
                <Field label="From" htmlFor="nt-qf">
                  <input id="nt-qf" className="input" type="time" value={draft.quietFrom} onChange={(e) => setDraft({ ...draft, quietFrom: e.target.value })} />
                </Field>
                <Field label="To" htmlFor="nt-qt">
                  <input id="nt-qt" className="input" type="time" value={draft.quietTo} onChange={(e) => setDraft({ ...draft, quietTo: e.target.value })} />
                </Field>
              </div>
            )}
            <label className="check-line">
              <input type="checkbox" checked={draft.digestOn} onChange={(e) => setDraft({ ...draft, digestOn: e.target.checked })} /> Morning digest of the day
            </label>
            {draft.digestOn && (
              <Field label="Digest at" htmlFor="nt-dg">
                <input id="nt-dg" className="input" type="time" value={draft.digest} onChange={(e) => setDraft({ ...draft, digest: e.target.value })} />
              </Field>
            )}
            <label className="check-line">
              <input type="checkbox" checked={draft.nudges} onChange={(e) => setDraft({ ...draft, nudges: e.target.checked })} /> Timer nudges (over the estimate, or a start time with no timer running)
            </label>
            <div className="actions">
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
                Save
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void test()}>
                Send a test notification
              </Button>
            </div>
          </form>

          <h3 className="sub-h">This device</h3>
          <DeviceLine support={support} configured={view.push.configured} registered={registered} busy={busy} onEnable={() => void enableDevice()} onDisable={() => void disableDevice()} />
          {view.devices.length > 0 && (
            <p className="note">
              Devices: {view.devices.map((d) => `${d.label} (added ${ago(d.addedAt)})`).join(", ")}
            </p>
          )}

          <h3 className="sub-h">Google Calendar</h3>
          {calendar ? (
            <p className="note">Connected{calendar.lastSync ? `, last synced ${ago(calendar.lastSync)}` : ""}{calendar.error ? `. Last error: ${calendar.error}` : "."}</p>
          ) : (
            <div className="actions">
              <Button size="sm" disabled={busy} onClick={() => void connectGoogle()}>
                Connect Google Calendar
              </Button>
            </div>
          )}
          {google && <p className="note" role="status">{google}</p>}
        </>
      )}
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      <ErrorLine error={error} />
    </Section>
  );
}

function DeviceLine({ support, configured, registered, busy, onEnable, onDisable }: { support: PushSupport; configured: boolean; registered: boolean; busy: boolean; onEnable(): void; onDisable(): void }) {
  if (!configured) return <p className="note">Phone notifications are not configured on the vault yet.</p>;
  if (support === "ios-install") return <p className="note">On iPhone and iPad, notifications need the app on your Home Screen: tap Share, then “Add to Home Screen”, open Archymedes from there and turn this on.</p>;
  if (support === "unsupported") return <p className="note">This browser cannot receive notifications. Email still works.</p>;
  if (support === "denied") return <p className="note">Notifications are blocked for this site. Allow them in the browser&apos;s site settings, then come back here.</p>;
  return registered ? (
    <div className="actions">
      <span className="muted">Notifications are on for this device.</span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onDisable}>
        Turn off on this device
      </Button>
    </div>
  ) : (
    <div className="actions">
      <Button size="sm" variant="primary" disabled={busy} onClick={onEnable}>
        Notify me on this device
      </Button>
      <span className="muted">Your browser will ask for permission.</span>
    </div>
  );
}

/** The vault names a device by a hash of its push endpoint (sha256, first 20 hex). */
async function deviceIdOf(endpoint: string): Promise<string | null> {
  try {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
    return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("").slice(0, 20);
  } catch {
    return null;
  }
}
