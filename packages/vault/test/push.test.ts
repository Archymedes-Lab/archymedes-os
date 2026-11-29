import { describe, expect, test } from "bun:test";
import { b64url, encryptPayload, generateVapidKeys, sendPush, unb64url, validSubscription, vapidJwt, type PushSubscriptionJson } from "../src/push";

const enc = new TextEncoder();

/** A browser's side of a subscription: its ECDH key pair and auth secret. */
async function browser() {
  const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const sub: PushSubscriptionJson = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))), auth: b64url(auth) } };
  return { kp, auth, sub };
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}

/** RFC 8291 decryption, written independently of the sender, as a user agent does it. */
async function decrypt(body: Uint8Array, ua: CryptoKeyPair, auth: Uint8Array<ArrayBuffer>): Promise<string> {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  expect(rs).toBe(4096);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256));
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(auth, ecdh, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ct));
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2); // last-record delimiter
  return new TextDecoder().decode(plain.slice(0, end));
}

describe("web push", () => {
  test("aes128gcm: what is sent decrypts to the payload with the browser's key", async () => {
    const { kp, auth, sub } = await browser();
    const payload = JSON.stringify({ title: "14:30 · Call Acme", body: "CMP-0042 starts soon.", url: "https://os.archymedes.xyz/app/#compass" });
    const body = await encryptPayload(sub, enc.encode(payload));
    expect(body.length).toBe(16 + 4 + 1 + 65 + enc.encode(payload).length + 1 + 16);
    expect(await decrypt(body, kp, auth)).toBe(payload);
    // A fresh key and salt per message: the same payload never encrypts the same way twice.
    expect(b64url(await encryptPayload(sub, enc.encode(payload)))).not.toBe(b64url(body));
    // Someone else's key cannot read it.
    const other = await browser();
    await expect(decrypt(body, other.kp, auth)).rejects.toThrow();
  });

  test("VAPID: an ES256 JWT for the push service's origin, verifiable with the public key", async () => {
    const keys = await generateVapidKeys();
    expect(unb64url(keys.publicKey).length).toBe(65);
    expect(unb64url(keys.privateKey).length).toBe(32);
    const now = Date.parse("2026-12-02T06:00:00Z");
    const jwt = await vapidJwt({ ...keys, subject: "mailto:ops@archymedes.xyz" }, "https://fcm.googleapis.com/fcm/send/abc", now);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(unb64url(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(unb64url(c)))).toEqual({ aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "mailto:ops@archymedes.xyz" });
    const pub = await crypto.subtle.importKey("raw", unb64url(keys.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(unb64url(s).length).toBe(64);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64url(s), enc.encode(`${h}.${c}`))).toBe(true);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64url(s), enc.encode(`${h}.${c}x`))).toBe(false);
  });

  test("send: headers per RFC 8030/8291/8292; 410 and 404 mean the subscription is gone", async () => {
    const keys = await generateVapidKeys();
    const { sub, kp, auth } = await browser();
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 201;
    const f = async (url: string, init?: RequestInit) => (calls.push({ url, init: init! }), new Response(null, { status }));
    const vapid = { ...keys, subject: "mailto:ops@archymedes.xyz" };
    expect(await sendPush(f, sub, '{"title":"hi"}', vapid, Date.now())).toEqual({ ok: true, status: 201 });
    const h = calls[0].init.headers as Record<string, string>;
    expect(calls[0].url).toBe(sub.endpoint);
    expect(h["Content-Encoding"]).toBe("aes128gcm");
    expect(h.TTL).toBe("3600");
    expect(h.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
    expect(await decrypt(calls[0].init.body as Uint8Array, kp, auth)).toBe('{"title":"hi"}');
    status = 410;
    expect(await sendPush(f, sub, "{}", vapid, Date.now())).toMatchObject({ ok: false, gone: true, status: 410 });
    status = 404;
    expect(await sendPush(f, sub, "{}", vapid, Date.now())).toMatchObject({ ok: false, gone: true });
    status = 429;
    expect(await sendPush(f, sub, "{}", vapid, Date.now())).toMatchObject({ ok: false, gone: false });
  });

  test("subscriptions are validated (https endpoint, a P-256 point, a 16-byte secret)", async () => {
    const { sub } = await browser();
    expect(validSubscription(sub)).toBe(true);
    expect(validSubscription({ ...sub, endpoint: "http://example.com/x" })).toBe(false);
    expect(validSubscription({ ...sub, keys: { ...sub.keys, auth: b64url(new Uint8Array(8)) } })).toBe(false);
    expect(validSubscription({ endpoint: sub.endpoint })).toBe(false);
  });
});
