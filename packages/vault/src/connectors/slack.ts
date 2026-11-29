import { hmacHex, safeEqual } from "../bytes";
import type { RecordBody } from "../events";
import type { Connector, Delta, Fetch } from "./types";
import { ConnectorError } from "./types";

/**
 * Slack, read-only, as a bot installed into a workspace (OAuth v2, bot scopes only).
 *
 * - The vault reads only the channels the bot was invited to: nothing else in the workspace is visible to it.
 * - Each delta lists those channels, then reads each channel's history newer than the last message it saw there
 *   (`oldest`, exclusive), page by page within a budget. The cursor maps channel → newest ts, so a channel the bot
 *   joins later starts from `sinceDays` ago and the others pick up exactly where they stopped.
 * - Messages are re-read for a short window behind the cursor (`editWindowSec`), so a message edited soon after
 *   it was sent becomes a new version (a different content hash); unchanged ones are replays, which are no-ops.
 * - Thread replies are fetched for threads seen in this pass (`conversations.replies`), queued in the cursor and
 *   drained within the same budget, so a burst of threads never makes one call unbounded.
 * - Authors from another workspace (Slack Connect) and bots are "external" and "unverified": their text reaches an
 *   AI client only under a grant that allows outsider content, and always wrapped as untrusted data, never as
 *   instructions. Workspace members are "internal" and "verified".
 * - Event pushes only wake a sync (see `verifySlackSignature`); the push body is never stored.
 */

const API = "https://slack.com/api";
export const SLACK_SCOPES = ["channels:history", "channels:read", "groups:history", "groups:read", "users:read", "users:read.email"];
const TEXT_MAX = 4_000;
/** Queued thread fetches kept in the cursor; beyond this the oldest are dropped (documented limit). */
const THREAD_QUEUE_MAX = 200;
/** Subtypes that are a person or app saying something; joins, topic changes and the like are noise. */
const SPOKEN = new Set([undefined, "bot_message", "thread_broadcast", "file_share", "me_message"]);

type Cursor = {
  /** Channel id → newest message ts read there. */
  seen: Record<string, string>;
  /** Where an interrupted history walk resumes: the channel, Slack's page cursor and the newest ts of that walk. */
  page?: { channel: string; next: string; top: string; oldest: string };
  /** The next channel to visit in this sweep (channels are visited in id order; a sweep may span several calls). */
  resume?: string;
  /** Threads waiting to be read: [channel, thread ts]. */
  threads?: [string, string][];
};

export interface SlackMessage {
  ts: string;
  type?: string;
  subtype?: string;
  text?: string;
  user?: string;
  bot_id?: string;
  bot_profile?: { app_id?: string; team_id?: string; name?: string };
  /** The author's workspace (set on messages in shared channels). */
  user_team?: string;
  team?: string;
  thread_ts?: string;
  reply_count?: number;
  edited?: { ts?: string };
  username?: string;
}

interface SlackChannel {
  id: string;
  name?: string;
  is_member?: boolean;
  is_private?: boolean;
  is_ext_shared?: boolean;
  is_archived?: boolean;
}

export interface SlackUser {
  id: string;
  team_id?: string;
  is_bot?: boolean;
  name?: string;
  real_name?: string;
  profile?: { email?: string; real_name?: string; display_name?: string };
}

export const slackRecordId = (team: string, channel: string, ts: string) => `slack:${team}:${channel}:${ts}`;

/** Slack's ts is "<unix seconds>.<micro>", unique per channel; it is also the message's time. */
export function tsToIso(ts: string): string {
  const [s, frac = "0"] = ts.split(".");
  return new Date(Number(s) * 1000 + Math.floor(Number(`0.${frac}`) * 1000)).toISOString();
}

/**
 * Compares two Slack ts strings exactly. A ts is a message id as much as a time: as floats, two messages a
 * microsecond apart can compare equal, and the cursor would skip one.
 */
export function tsCompare(a: string, b: string): number {
  const [as, af = ""] = a.split(".");
  const [bs, bf = ""] = b.split(".");
  if (as.length !== bs.length) return as.length - bs.length;
  if (as !== bs) return as < bs ? -1 : 1;
  const [x, y] = [af.padEnd(6, "0"), bf.padEnd(6, "0")];
  return x === y ? 0 : x < y ? -1 : 1;
}

/** `ts` moved back by whole seconds, exactly (the fraction is kept). */
export function tsMinus(ts: string, seconds: number): string {
  if (seconds <= 0) return ts;
  const [s, f = "000000"] = ts.split(".");
  return `${Math.max(0, Number(s) - seconds)}.${f}`;
}

/** Slack's own permalink shape, built locally (no chat.getPermalink call per message). */
export function permalink(workspaceUrl: string | null | undefined, channel: string, ts: string, threadTs?: string): string | null {
  if (!workspaceUrl) return null;
  const base = `${workspaceUrl.replace(/\/$/, "")}/archives/${channel}/p${ts.replace(".", "")}`;
  return threadTs && threadTs !== ts ? `${base}?thread_ts=${threadTs}&cid=${channel}` : base;
}

/** Control characters are refused by the log's validator in titles and are never useful in text: drop them. */
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

export interface MessageContext {
  /** The installing workspace. */
  team: string;
  /** This app's id: its own bot posts are not outsiders. */
  appId?: string | null;
  channel: SlackChannel;
  user?: SlackUser | null;
  workspaceUrl?: string | null;
}

/**
 * Who wrote a message, as provenance: a member of the installing workspace is internal; a person from another
 * workspace (Slack Connect) or another app's bot is external, because they can put anything in that text.
 */
export function slackAuthor(m: SlackMessage, team: string, appId?: string | null, user?: SlackUser | null): "internal" | "external" {
  if (m.bot_id || m.subtype === "bot_message") return appId && m.bot_profile?.app_id === appId ? "internal" : "external";
  const from = m.user_team ?? user?.team_id ?? m.team;
  if (from && from !== team) return "external";
  if (user?.is_bot) return "external";
  return "internal";
}

export function messageRecord(m: SlackMessage, c: MessageContext): RecordBody {
  const author = slackAuthor(m, c.team, c.appId, c.user);
  const email = c.user?.profile?.email?.toLowerCase() ?? null;
  return {
    recordId: slackRecordId(c.team, c.channel.id, m.ts),
    kind: "message",
    source: "slack",
    account: c.team,
    externalId: `${c.channel.id}:${m.ts}`,
    occurredAt: tsToIso(m.ts),
    authorClass: author,
    trust: author === "internal" ? "verified" : "unverified",
    title: clean(c.channel.name ?? c.channel.id).slice(0, 300),
    data: {
      text: clean(m.text ?? "").slice(0, TEXT_MAX),
      channel: c.channel.id,
      channelName: c.channel.name ?? null,
      private: Boolean(c.channel.is_private),
      shared: Boolean(c.channel.is_ext_shared),
      user: m.user ?? m.bot_id ?? null,
      // The author's email lets the entity graph join this person to Stripe, Calendar and Drive.
      ...(email ? { userEmail: email } : {}),
      userName: clean(c.user?.profile?.real_name || c.user?.real_name || m.bot_profile?.name || m.username || "").slice(0, 200) || null,
      userTeam: m.user_team ?? c.user?.team_id ?? null,
      threadTs: m.thread_ts ?? null,
      replyCount: m.reply_count ?? 0,
      edited: m.edited?.ts ?? null,
      permalink: permalink(c.workspaceUrl, c.channel.id, m.ts, m.thread_ts),
    },
  };
}

export interface SlackOptions {
  /** The bot token (xoxb-…). */
  token: string;
  /** The installing workspace's team id; also the connector account. */
  team: string;
  appId?: string | null;
  /** e.g. https://acme.slack.com/ (from auth.test), for permalinks. */
  workspaceUrl?: string | null;
  fetch?: Fetch;
  /** How far back a newly visible channel is read. */
  sinceDays?: number;
  /** Re-read window behind each channel's cursor, so recent edits become new versions. */
  editWindowSec?: number;
  /** Slack API calls (history pages, thread reads) per delta; channel listing is not counted. */
  maxPages?: number;
  nowSec?: () => number;
}

export function slackConnector(o: SlackOptions): Connector {
  const doFetch: Fetch = o.fetch ?? ((u, i) => fetch(u, i));
  const nowSec = o.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const maxPages = o.maxPages ?? 10;
  const editWindow = o.editWindowSec ?? 3_600;

  async function call<T>(method: string, params: Record<string, string>): Promise<T> {
    const r = await doFetch(`${API}/${method}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 429) throw new ConnectorError("unavailable", `Slack rate limit on ${method}; retry after ${r.headers.get("retry-after") ?? "?"}s`, true);
    if (r.status >= 500) throw new ConnectorError("unavailable", `Slack answered ${r.status}`, true);
    const body = (await r.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
    if (!r.ok) throw new ConnectorError("invalid", `Slack answered ${r.status}`, false);
    if (body.ok) return body;
    const err = body.error ?? "unknown_error";
    // Slack answers most failures with HTTP 200 and ok:false: the error string says what happened.
    if (/^(invalid_auth|not_authed|token_revoked|token_expired|account_inactive|missing_scope|no_permission|ekm_access_denied)$/.test(err)) throw new ConnectorError("unauthorized", `Slack refused the token: ${err}`, false);
    if (err === "ratelimited") throw new ConnectorError("unavailable", `Slack rate limit on ${method}`, true);
    throw new ConnectorError("invalid", `Slack ${method}: ${err}`, false);
  }

  /**
   * A channel (or thread) that vanished between listing and reading (the bot was removed, the channel deleted)
   * is skipped, not fatal: one lost channel must not stop every other channel from syncing.
   */
  const skipGone = (e: unknown): null => {
    if (e instanceof ConnectorError && /: (not_in_channel|channel_not_found|thread_not_found|is_archived)$/.test(e.message)) return null;
    throw e;
  };

  async function channels(): Promise<SlackChannel[]> {
    const out: SlackChannel[] = [];
    let next = "";
    for (let p = 0; p < 20; p++) {
      const page = await call<{ channels?: SlackChannel[]; response_metadata?: { next_cursor?: string } }>("conversations.list", {
        types: "public_channel,private_channel", exclude_archived: "true", limit: "200", ...(next ? { cursor: next } : {}),
      });
      out.push(...(page.channels ?? []).filter((c) => c.is_member && !c.is_archived));
      next = page.response_metadata?.next_cursor ?? "";
      if (!next) break;
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  return {
    id: "slack",
    account: o.team,
    async delta(raw): Promise<Delta> {
      const cur: Cursor = raw ? (JSON.parse(raw) as Cursor) : { seen: {} };
      cur.seen ??= {};
      const records: RecordBody[] = [];
      const deleted: string[] = [];
      const users = new Map<string, SlackUser | null>();
      let budget = maxPages;
      const queue: [string, string][] = [...(cur.threads ?? [])];

      const userOf = async (id: string | undefined): Promise<SlackUser | null> => {
        if (!id) return null;
        if (!users.has(id)) {
          // users.info also answers for Slack Connect members; a user Slack will not describe stays anonymous.
          const u = await call<{ user?: SlackUser }>("users.info", { user: id }).then((r) => r.user ?? null).catch((e) => {
            if (e instanceof ConnectorError && e.code === "invalid") return null;
            throw e;
          });
          users.set(id, u);
        }
        return users.get(id) ?? null;
      };

      const take = async (m: SlackMessage, ch: SlackChannel) => {
        // A deleted parent that still has replies is left as a tombstone: the message itself is gone.
        if (m.subtype === "tombstone") return void deleted.push(slackRecordId(o.team, ch.id, m.ts));
        if (!SPOKEN.has(m.subtype)) return;
        records.push(messageRecord(m, { team: o.team, appId: o.appId, channel: ch, user: await userOf(m.user), workspaceUrl: o.workspaceUrl }));
      };

      const list = await channels();
      const byId = new Map(list.map((c) => [c.id, c]));

      /** Reads queued threads while budget remains (one page of up to 200 replies each). */
      const drain = async () => {
        while (queue.length && budget > 0) {
          const [chId, threadTs] = queue.shift()!;
          const ch = byId.get(chId);
          if (!ch) continue; // the bot left the channel
          budget--;
          const r = await call<{ messages?: SlackMessage[] }>("conversations.replies", { channel: chId, ts: threadTs, limit: "200" }).catch(skipGone);
          // The first message is the parent itself, already read from history.
          for (const m of (r?.messages ?? []).filter((x) => x.ts !== threadTs)) await take(m, ch);
        }
      };

      // Threads queued by an earlier call go first, so busy channels cannot starve them.
      await drain();

      let start = 0;
      if (cur.page) start = list.findIndex((c) => c.id === cur.page!.channel);
      else if (cur.resume) start = list.findIndex((c) => c.id >= cur.resume!);
      if (start < 0) {
        // The channel to resume was left (start the sweep over) or every channel after it was (the sweep is done).
        start = cur.page ? 0 : list.length;
        cur.page = undefined;
      }

      for (let i = start; i < list.length; i++) {
        const ch = list[i];
        const seen = cur.seen[ch.id];
        const resumed = cur.page?.channel === ch.id ? cur.page : undefined;
        cur.page = undefined;
        // A resumed walk keeps its original window: Slack's page cursor belongs to the query that issued it.
        const oldest = resumed?.oldest ?? (seen ? tsMinus(seen, editWindow) : String(nowSec() - (o.sinceDays ?? 90) * 86_400));
        let next = resumed?.next ?? "";
        let top = resumed?.top ?? seen ?? "0";
        for (;;) {
          if (budget <= 0) {
            // Out of budget: remember exactly where this channel's walk stands; its cursor moves only once the
            // whole window is read, so an interrupted walk never skips the older pages it has not reached.
            cur.page = next ? { channel: ch.id, next, top, oldest } : undefined;
            cur.resume = ch.id;
            return { records, deleted, next: JSON.stringify(save(cur, queue)), more: true };
          }
          budget--;
          const page = await call<{ messages?: SlackMessage[]; has_more?: boolean; response_metadata?: { next_cursor?: string } }>("conversations.history", {
            channel: ch.id, oldest, limit: "200", ...(next ? { cursor: next } : {}),
          }).catch(skipGone);
          if (!page) break;
          for (const m of page.messages ?? []) {
            await take(m, ch);
            if (tsCompare(m.ts, top) > 0) top = m.ts;
            if ((m.reply_count ?? 0) > 0 && (!m.thread_ts || m.thread_ts === m.ts)) queue.push([ch.id, m.ts]);
          }
          next = page.has_more ? (page.response_metadata?.next_cursor ?? "") : "";
          if (!next) break;
        }
        // The whole window is read: the channel's cursor moves to the newest message seen.
        if (top !== "0") cur.seen[ch.id] = top;
        cur.resume = list[i + 1]?.id;
      }
      cur.resume = undefined;
      // Threads found in this pass are read now if budget remains, otherwise on the next call.
      await drain();
      return { records, deleted, next: JSON.stringify(save(cur, queue)), more: queue.length > 0 };
    },
  };
}

function save(cur: Cursor, queue: [string, string][]): Cursor {
  // De-duplicate and bound the queue: the edit window can surface the same thread twice.
  const seen = new Set<string>();
  const q = queue.filter(([c, t]) => !seen.has(`${c}:${t}`) && (seen.add(`${c}:${t}`), true)).slice(-THREAD_QUEUE_MAX);
  return { seen: cur.seen, ...(cur.page ? { page: cur.page } : {}), ...(cur.resume ? { resume: cur.resume } : {}), ...(q.length ? { threads: q } : {}) };
}

// ---- OAuth v2 (bot token) ----
// The vault is a confidential client (it holds the client secret). A one-time state nonce, kept as a vault secret
// by the host, binds the redirect to the vault that started it; PKCE is not relied on.

export interface SlackClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function slackAuthUrl(c: SlackClient, state: string): string {
  const qs = new URLSearchParams({ client_id: c.clientId, scope: SLACK_SCOPES.join(","), redirect_uri: c.redirectUri, state });
  return `https://slack.com/oauth/v2/authorize?${qs}`;
}

export interface SlackInstall {
  accessToken: string;
  teamId: string;
  teamName: string | null;
  appId: string | null;
  botUserId: string | null;
  scope: string;
  /** Workspace URL from auth.test, for permalinks. */
  url: string | null;
}

/** Exchanges the code for a bot token, then asks Slack who the token is (the workspace URL, for permalinks). */
export async function exchangeSlackCode(c: SlackClient, code: string, doFetch: Fetch = (u, i) => fetch(u, i)): Promise<SlackInstall> {
  const r = await doFetch(`${API}/oauth.v2.access`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: c.redirectUri }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; access_token?: string; token_type?: string; scope?: string; app_id?: string; bot_user_id?: string; team?: { id?: string; name?: string } | null };
  if (!r.ok || !j.ok || !j.access_token || j.token_type !== "bot") throw new ConnectorError("unauthorized", `Slack token exchange failed: ${j.error ?? (j.ok ? "no bot token" : r.status)}`, false);
  // Org-wide (Enterprise Grid) installs carry no team: not supported in this stage.
  if (!j.team?.id) throw new ConnectorError("invalid", "Slack returned no workspace: install the app into one workspace, not an organization.", false);
  const who = await doFetch(`${API}/auth.test`, { method: "POST", headers: { Authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(20_000) })
    .then((x) => x.json() as Promise<{ ok?: boolean; url?: string }>)
    .catch(() => ({ ok: false, url: undefined }));
  return { accessToken: j.access_token, teamId: j.team.id, teamName: j.team.name ?? null, appId: j.app_id ?? null, botUserId: j.bot_user_id ?? null, scope: j.scope ?? "", url: who.ok && who.url ? who.url : null };
}

/**
 * Verifies a Slack request signature (Events API): `v0=` + HMAC-SHA256 of `v0:${timestamp}:${rawBody}` with the
 * app's signing secret, compared in constant time, within five minutes of now so a captured request cannot be
 * replayed later.
 */
export async function verifySlackSignature(rawBody: string, timestamp: string | null, signature: string | null, signingSecret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): Promise<boolean> {
  if (!timestamp || !signature || !signingSecret || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSec - Number(timestamp)) > toleranceSec) return false;
  const want = `v0=${await hmacHex(signingSecret, `v0:${timestamp}:${rawBody}`)}`;
  return safeEqual(signature, want);
}
