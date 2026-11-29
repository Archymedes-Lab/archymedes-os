import type { RecordBody } from "./events";

/**
 * Coherence (architecture §4): the same person, company or customer seen in Stripe, Calendar, Drive and Slack resolves to
 * one entity. The rules are deterministic code; nothing here guesses. Keys are blinded (HMAC with the vault's own
 * key) before they are stored, so the index never holds an email address in the clear.
 */

export type EntityKind = "person" | "org" | "customer";

export interface EntityKey {
  /** Normalized key, e.g. "email:ada@acme.com", "domain:acme.com", "stripe:cus_123". */
  key: string;
  kind: EntityKind;
  /** What to show for the entity (sealed at rest). */
  display: string;
  /** How the record relates to the entity. */
  rel: string;
}

/** Mailbox providers: an address there says nothing about the company someone works for. */
const PUBLIC_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "yandex.com", "mail.com",
]);

const EMAIL = /^[^\s@]{1,64}@([a-z0-9-]+(\.[a-z0-9-]+)+)$/;

export function normEmail(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const e = s.trim().toLowerCase();
  return EMAIL.test(e) ? e : null;
}

export function domainOf(email: string): string | null {
  const d = email.split("@")[1];
  return d && !PUBLIC_DOMAINS.has(d) ? d : null;
}

function person(email: string, rel: string, name?: string | null): EntityKey[] {
  const out: EntityKey[] = [{ key: `email:${email}`, kind: "person", display: name?.trim() || email, rel }];
  const d = domainOf(email);
  if (d) out.push({ key: `domain:${d}`, kind: "org", display: d, rel: `${rel}_org` });
  return out;
}

/**
 * The entity keys a record mentions. Keys that appear together in one record and name the same party (a Stripe
 * customer and its billing email) are the same entity; the vault merges them.
 */
export function entityKeys(r: RecordBody): EntityKey[] {
  const d = r.data as Record<string, unknown>;
  const out: EntityKey[] = [];
  switch (r.kind) {
    case "payment": {
      const email = normEmail(d.email);
      if (typeof d.customer === "string" && d.customer) out.push({ key: `stripe:${d.customer}`, kind: "customer", display: (typeof d.name === "string" && d.name) || email || d.customer, rel: "paid" });
      if (email) out.push(...person(email, "paid", typeof d.name === "string" ? d.name : null));
      break;
    }
    case "event": {
      const org = normEmail(d.organizer);
      if (org) out.push(...person(org, "organized"));
      for (const a of Array.isArray(d.attendees) ? d.attendees : []) {
        const e = normEmail(a);
        if (e && e !== org) out.push(...person(e, "attended"));
      }
      break;
    }
    case "file": {
      for (const o of Array.isArray(d.owners) ? d.owners : []) {
        const e = normEmail((o as { email?: unknown })?.email ?? o);
        if (e) out.push(...person(e, "owns", (o as { name?: string })?.name ?? null));
      }
      const m = normEmail(d.lastModifiedBy);
      if (m) out.push(...person(m, "edited"));
      break;
    }
    case "message": {
      // The author of a Slack message: the same person as in a Stripe charge or a meeting, by email.
      const e = normEmail(d.userEmail);
      if (e) out.push(...person(e, "wrote", typeof d.userName === "string" ? d.userName : null));
      break;
    }
    default:
      break;
  }
  // One entry per (key, rel).
  const seen = new Set<string>();
  return out.filter((k) => !seen.has(`${k.key}|${k.rel}`) && (seen.add(`${k.key}|${k.rel}`), true));
}

/** Which keys in one record are the same party (merge groups): a customer and its billing email. */
export function sameParty(keys: EntityKey[]): string[][] {
  const customer = keys.find((k) => k.kind === "customer" && k.rel === "paid");
  const payer = keys.find((k) => k.kind === "person" && k.rel === "paid");
  return customer && payer ? [[customer.key, payer.key]] : [];
}

/** The text a record contributes to keyword search: what people would search for, nothing more. */
export function searchText(r: RecordBody): string {
  const d = r.data as Record<string, unknown>;
  const parts: string[] = [r.title ?? ""];
  for (const k of ["text", "summary", "description", "name", "currency", "status", "mimeType"]) if (typeof d[k] === "string") parts.push(d[k] as string);
  if (r.kind === "payment" && typeof d.customer === "string") parts.push(d.customer);
  if (r.kind === "message") for (const k of ["channelName", "userName"]) if (typeof d[k] === "string") parts.push(d[k] as string);
  for (const a of Array.isArray(d.attendees) ? d.attendees : []) if (typeof a === "string") parts.push(a);
  return parts.join("\n").slice(0, 50_000);
}

/** Turns free text into a safe FTS5 query: quoted terms, AND-ed, so no FTS syntax from a caller is ever parsed. */
export function ftsQuery(q: string): string | null {
  const terms = q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_@.-]*/gu)?.slice(0, 12) ?? [];
  const clean = terms.map((t) => t.replace(/"/g, "")).filter((t) => t.length > 1);
  return clean.length ? clean.map((t) => `"${t}"`).join(" ") : null;
}
