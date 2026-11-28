import type { RecordBody } from "../events";
import type { Connector, Delta, Fetch } from "./types";
import { ConnectorError } from "./types";

/**
 * Google Drive with `drive.file` (architecture §6: light scopes first). The vault sees only the files the person
 * picked for it (Google Picker) or that it created: never their whole Drive, and no restricted-scope review.
 *
 * - First run lists the visible files, then follows the Changes API from a start token.
 * - Google Docs are exported as plain text; small text files are read directly; other files keep metadata only.
 * - Files owned by someone else are "external" and "unverified": their text reaches an AI client only under a
 *   grant that allows outsider content, and always wrapped as untrusted data.
 */

const API = "https://www.googleapis.com/drive/v3";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FIELDS = "id,name,mimeType,modifiedTime,createdTime,trashed,size,webViewLink,owners(emailAddress,displayName,me),lastModifyingUser(emailAddress)";
const TEXT_MAX = 20_000;
const DIRECT_TEXT = /^(text\/(plain|markdown|csv)|application\/json)$/;

type Cursor = { pageToken?: string; listPage?: string; startToken?: string };

interface GFile {
  id: string;
  name?: string;
  mimeType?: string;
  modifiedTime?: string;
  createdTime?: string;
  trashed?: boolean;
  size?: string;
  webViewLink?: string;
  owners?: { emailAddress?: string; displayName?: string; me?: boolean }[];
  lastModifyingUser?: { emailAddress?: string };
}

export const driveRecordId = (account: string, fileId: string) => `drive:${account}:${fileId}`;

export function fileRecord(f: GFile, account: string, text: string | null): RecordBody {
  const mine = Boolean(f.owners?.some((o) => o.me));
  return {
    recordId: driveRecordId(account, f.id),
    kind: "file",
    source: "drive",
    account,
    externalId: f.id,
    occurredAt: new Date(f.modifiedTime ?? f.createdTime ?? 0).toISOString(),
    authorClass: mine ? "self" : "external",
    trust: mine ? "verified" : "unverified",
    title: (f.name ?? "").slice(0, 300),
    data: {
      name: f.name ?? null,
      mimeType: f.mimeType ?? null,
      modifiedTime: f.modifiedTime ?? null,
      webViewLink: f.webViewLink ?? null,
      owners: (f.owners ?? []).map((o) => ({ email: o.emailAddress ?? null, name: o.displayName ?? null })),
      lastModifiedBy: f.lastModifyingUser?.emailAddress ?? null,
      ...(text !== null ? { text } : {}),
    },
  };
}

export interface DriveOptions {
  accessToken: () => Promise<string>;
  account: string;
  maxPages?: number;
  fetch?: Fetch;
}

export function driveConnector(o: DriveOptions): Connector {
  const doFetch: Fetch = o.fetch ?? ((u, i) => fetch(u, i));
  const maxPages = o.maxPages ?? 3;

  async function get(path: string, params: Record<string, string>, raw = false): Promise<unknown> {
    const qs = new URLSearchParams(params).toString();
    const r = await doFetch(`${API}${path}${qs ? `?${qs}` : ""}`, { headers: { Authorization: `Bearer ${await o.accessToken()}` }, signal: AbortSignal.timeout(30_000) });
    if (r.status === 401 || r.status === 403) throw new ConnectorError("unauthorized", "Google refused the Drive token", false);
    if (r.status === 429 || r.status >= 500) throw new ConnectorError("unavailable", `Google Drive answered ${r.status}`, true);
    if (r.status === 404) return null;
    if (!r.ok) throw new ConnectorError("invalid", `Google Drive answered ${r.status}`, false);
    return raw ? r.text() : r.json();
  }

  async function textOf(f: GFile): Promise<string | null> {
    if (f.trashed) return null;
    if (f.mimeType === "application/vnd.google-apps.document") return ((await get(`/files/${encodeURIComponent(f.id)}/export`, { mimeType: "text/plain" }, true)) as string | null)?.slice(0, TEXT_MAX) ?? null;
    if (f.mimeType && DIRECT_TEXT.test(f.mimeType) && Number(f.size ?? 0) <= 1_000_000) return ((await get(`/files/${encodeURIComponent(f.id)}`, { alt: "media" }, true)) as string | null)?.slice(0, TEXT_MAX) ?? null;
    return null;
  }

  return {
    id: "drive",
    account: o.account,
    async delta(raw): Promise<Delta> {
      let cur: Cursor = raw ? (JSON.parse(raw) as Cursor) : {};
      const records: RecordBody[] = [];
      const deleted: string[] = [];
      if (!cur.pageToken) {
        // First run: take the start token before listing, so nothing changed during the listing is missed.
        cur.startToken ??= ((await get("/changes/startPageToken", {})) as { startPageToken: string }).startPageToken;
        for (let p = 0; p < maxPages; p++) {
          const page = (await get("/files", { pageSize: "100", q: "trashed = false", fields: `nextPageToken,files(${FIELDS})`, ...(cur.listPage ? { pageToken: cur.listPage } : {}) })) as { files?: GFile[]; nextPageToken?: string };
          for (const f of page.files ?? []) records.push(fileRecord(f, o.account, await textOf(f)));
          if (!page.nextPageToken) return { records, next: JSON.stringify({ pageToken: cur.startToken } satisfies Cursor), more: false };
          cur = { ...cur, listPage: page.nextPageToken };
        }
        return { records, next: JSON.stringify(cur), more: true };
      }
      for (let p = 0; p < maxPages; p++) {
        const page = (await get("/changes", { pageToken: cur.pageToken!, includeRemoved: "true", pageSize: "100", fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FIELDS}))` })) as {
          changes?: { fileId: string; removed?: boolean; file?: GFile }[];
          nextPageToken?: string;
          newStartPageToken?: string;
        };
        for (const c of page.changes ?? []) {
          if (c.removed || !c.file || c.file.trashed) deleted.push(driveRecordId(o.account, c.fileId));
          else records.push(fileRecord(c.file, o.account, await textOf(c.file)));
        }
        if (page.newStartPageToken) return { records, deleted, next: JSON.stringify({ pageToken: page.newStartPageToken } satisfies Cursor), more: false };
        if (!page.nextPageToken) break;
        cur = { pageToken: page.nextPageToken };
      }
      return { records, deleted, next: JSON.stringify(cur), more: true };
    },
  };
}
