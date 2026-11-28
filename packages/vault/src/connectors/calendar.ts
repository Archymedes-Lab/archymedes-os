import { sha256hex } from "../bytes";
import type { RecordBody } from "../events";
import type { Connector, Delta, Fetch } from "./types";
import { ConnectorError } from "./types";

/**
 * Google Calendar, read-only (`calendar.readonly`, a sensitive but not restricted scope).
 *
 * - First run lists events from `sinceDays` ago with `singleEvents`, page by page, and ends with a `nextSyncToken`.
 * - Later runs pass the sync token and receive only what changed, including cancellations.
 * - A 410 from Google means the token expired: the connector starts a full resync (replays are no-ops).
 * - Attendee addresses are kept in the sealed body; outsiders' free text (descriptions) is not stored at all in
 *   this stage, so nothing an outsider wrote can reach an AI client through this source.
 */

const API = "https://www.googleapis.com/calendar/v3";
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

type Cursor = { syncToken?: string; pageToken?: string; full?: boolean };

interface GEvent {
  id: string;
  status: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  organizer?: { email?: string; self?: boolean };
  attendees?: { email?: string; responseStatus?: string; self?: boolean }[];
  updated?: string;
  htmlLink?: string;
}

export function eventRecord(e: GEvent, account: string): RecordBody {
  const when = e.start?.dateTime ?? (e.start?.date ? `${e.start.date}T00:00:00Z` : e.updated ?? new Date(0).toISOString());
  const self = Boolean(e.organizer?.self);
  return {
    recordId: `calendar:${account}:${e.id}`,
    kind: "event",
    source: "calendar",
    account,
    externalId: e.id,
    occurredAt: new Date(when).toISOString(),
    authorClass: self ? "self" : "external",
    trust: self ? "verified" : "unverified",
    title: (e.summary ?? "").slice(0, 300),
    data: {
      status: e.status,
      start: e.start?.dateTime ?? e.start?.date ?? null,
      end: e.end?.dateTime ?? e.end?.date ?? null,
      organizer: e.organizer?.email ?? null,
      attendees: (e.attendees ?? []).map((a) => a.email ?? "").filter(Boolean),
      accepted: (e.attendees ?? []).filter((a) => a.responseStatus === "accepted").length,
      updated: e.updated ?? null,
    },
  };
}

export interface CalendarOptions {
  /** A fresh access token (the caller refreshes it). */
  accessToken: () => Promise<string>;
  account: string;
  calendarId?: string;
  sinceDays?: number;
  maxPages?: number;
  fetch?: Fetch;
  now?: () => number;
}

export function calendarConnector(o: CalendarOptions): Connector {
  const doFetch = o.fetch ?? ((u, i) => fetch(u, i));
  const cal = encodeURIComponent(o.calendarId ?? "primary");
  const maxPages = o.maxPages ?? 5;
  return {
    id: "calendar",
    account: o.account,
    async delta(raw): Promise<Delta> {
      let cur: Cursor = raw ? (JSON.parse(raw) as Cursor) : { full: true };
      const records: RecordBody[] = [];
      for (let p = 0; p < maxPages; p++) {
        const qs = new URLSearchParams({ maxResults: "250", singleEvents: "true", showDeleted: "true" });
        if (cur.pageToken) qs.set("pageToken", cur.pageToken);
        else if (cur.syncToken) qs.set("syncToken", cur.syncToken);
        if (!cur.syncToken) qs.set("timeMin", new Date((o.now?.() ?? Date.now()) - (o.sinceDays ?? 180) * 86_400_000).toISOString());
        if (cur.syncToken && cur.pageToken) qs.set("syncToken", cur.syncToken);
        const r = await doFetch(`${API}/calendars/${cal}/events?${qs}`, { headers: { Authorization: `Bearer ${await o.accessToken()}` }, signal: AbortSignal.timeout(20_000) });
        if (r.status === 410) return { records, next: JSON.stringify({ full: true } satisfies Cursor), more: true };
        if (r.status === 401 || r.status === 403) throw new ConnectorError("unauthorized", "Google refused the calendar token", false);
        if (r.status === 429 || r.status >= 500) throw new ConnectorError("unavailable", `Google Calendar answered ${r.status}`, true);
        if (!r.ok) throw new ConnectorError("invalid", `Google Calendar answered ${r.status}`, false);
        const page = (await r.json()) as { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };
        records.push(...(page.items ?? []).map((e) => eventRecord(e, o.account)));
        if (page.nextPageToken) {
          cur = { syncToken: cur.syncToken, pageToken: page.nextPageToken };
          continue;
        }
        if (!page.nextSyncToken) throw new ConnectorError("invalid", "Google Calendar returned neither a page nor a sync token", false);
        return { records, next: JSON.stringify({ syncToken: page.nextSyncToken } satisfies Cursor), more: false };
      }
      return { records, next: JSON.stringify(cur), more: true };
    },
  };
}

// ---- OAuth (authorization code + PKCE, offline access) ----

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c] ?? "");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c] ?? "");
  return { verifier, challenge };
}

export function authUrl(c: GoogleClient, state: string, challenge: string): string {
  const qs = new URLSearchParams({
    // One consent for both light-scope sources, plus the account's email (openid) to name and resolve it.
    client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: ["openid", "email", CALENDAR_SCOPE, "https://www.googleapis.com/auth/drive.file"].join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state, code_challenge: challenge, code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs}`;
}

export interface GoogleTokens { accessToken: string; refreshToken: string | null; expiresAt: number; scope: string; email?: string | null }

/** The email in an ID token received directly from Google's token endpoint over TLS (OIDC §3.1.3.7: no signature check needed for this channel). */
export function idTokenEmail(idToken: string | undefined): string | null {
  try {
    const payload = JSON.parse(atob((idToken ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { email?: string; email_verified?: boolean };
    return payload.email && payload.email_verified !== false ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function tokenCall(body: Record<string, string>, doFetch: Fetch, now: number): Promise<GoogleTokens> {
  const r = await doFetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; id_token?: string };
  if (!r.ok || !j.access_token) throw new ConnectorError("unauthorized", `Google token exchange failed: ${j.error ?? r.status}`, false);
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? null, expiresAt: now + (j.expires_in ?? 3600) * 1000 - 60_000, scope: j.scope ?? "", email: idTokenEmail(j.id_token) };
}

export const exchangeCode = (c: GoogleClient, code: string, verifier: string, doFetch: Fetch = (u, i) => fetch(u, i), now = Date.now()) =>
  tokenCall({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri, grant_type: "authorization_code", code_verifier: verifier }, doFetch, now);

export const refreshTokens = (c: GoogleClient, refreshToken: string, doFetch: Fetch = (u, i) => fetch(u, i), now = Date.now()) =>
  tokenCall({ refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: "refresh_token" }, doFetch, now);

/** Calendar accounts are identified by a hash of the email, so the id leaks nothing in logs or keys. */
export const accountId = async (email: string) => `g-${(await sha256hex(email.toLowerCase())).slice(0, 16)}`;
