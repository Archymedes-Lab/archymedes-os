/**
 * Web Push with no third-party service and no dependencies, on WebCrypto only:
 *
 * - VAPID (RFC 8292): an ES256 JWT signed with the operator's P-256 key, sent as `Authorization: vapid t=…, k=…`.
 * - Message encryption (RFC 8291, aes128gcm per RFC 8188): ECDH P-256 with the browser's key, HKDF-SHA-256 with
 *   the subscription's auth secret, AES-128-GCM, one record.
 *
 * A subscription the push service reports gone (404/410) must be removed; the caller does that.
 */

import type { Fetch } from "./notify";

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Vapid {
  /** Uncompressed P-256 public key (65 bytes), base64url. */
  publicKey: string;
  /** The private scalar d (32 bytes), base64url. */
  privateKey: string;
  /** "mailto:…" or an https URL, so a push service can reach the operator. */
  subject: string;
}

const enc = new TextEncoder();

export function b64url(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

const cat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};

/** A fresh VAPID key pair (for scripts/vapid-keys.ts and tests). */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { publicKey: b64url(raw), privateKey: jwk.d! };
}

export function validSubscription(s: unknown): s is PushSubscriptionJson {
  const x = s as PushSubscriptionJson;
  if (!x || typeof x !== "object" || typeof x.endpoint !== "string" || !x.keys || typeof x.keys.p256dh !== "string" || typeof x.keys.auth !== "string") return false;
  let u: URL;
  try {
    u = new URL(x.endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || x.endpoint.length > 1_000) return false;
  try {
    return unb64url(x.keys.p256dh).length === 65 && unb64url(x.keys.p256dh)[0] === 4 && unb64url(x.keys.auth).length === 16;
  } catch {
    return false;
  }
}

async function signingKey(v: Vapid): Promise<CryptoKey> {
  const pub = unb64url(v.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY must be an uncompressed P-256 point (65 bytes, base64url).");
  return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), d: v.privateKey, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** The VAPID JWT for one push service origin, valid for 12 hours from `nowMs`. */
export async function vapidJwt(v: Vapid, endpoint: string, nowMs: number): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: v.subject })));
  const input = `${header}.${claims}`;
  // WebCrypto's ECDSA signature is r ‖ s (IEEE P1363): exactly JWS ES256.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(v), enc.encode(input)));
  return `${input}.${b64url(sig)}`;
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}

export const RECORD_SIZE = 4096;

/**
 * RFC 8291 encryption of one message for one subscription. `local` and `salt` are injectable for tests; by default
 * a fresh ECDH key pair and salt are made per message.
 */
export async function encryptPayload(sub: PushSubscriptionJson, plaintext: Uint8Array, opts: { local?: CryptoKeyPair; salt?: Uint8Array<ArrayBuffer> } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = unb64url(sub.keys.p256dh);
  const auth = unb64url(sub.keys.auth);
  const local = opts.local ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, cat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  if (plaintext.length + 1 + 16 > RECORD_SIZE) throw new Error("Push payload too large.");
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // One record: the payload, then the last-record delimiter 0x02 (no further padding).
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return cat(header, ct);
}

export type PushResult = { ok: true; status: number } | { ok: false; status: number; gone: boolean; error: string };

/** Sends one encrypted message. `gone` means the subscription no longer exists: remove it. */
export async function sendPush(doFetch: Fetch, sub: PushSubscriptionJson, payload: string, vapid: Vapid, nowMs: number, ttlSeconds = 3600): Promise<PushResult> {
  const body = await encryptPayload(sub, enc.encode(payload));
  const r = await doFetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${await vapidJwt(vapid, sub.endpoint, nowMs)}, k=${vapid.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(Math.max(0, Math.floor(ttlSeconds))),
      Urgency: "high",
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (r.ok) return { ok: true, status: r.status };
  return { ok: false, status: r.status, gone: r.status === 404 || r.status === 410, error: `Push service answered ${r.status}` };
}
