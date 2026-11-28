import { b64, concat, unb64, utf8 } from "./bytes";

/**
 * Envelope encryption (architecture §5, ported from ctx-engine's crypto.rs onto WebCrypto AES-256-GCM).
 *
 * - Each vault has a data key (DEK), versioned. Payloads are sealed with it; the caller's associated data (the
 *   plaintext event header) is bound in, so a payload cannot be moved under another header.
 * - The DEK is stored only wrapped by a key-encryption key (KEK) that lives outside the database (a Worker secret
 *   now, a KMS later). KEKs are numbered: new wraps use the highest id, old ids still unwrap (rotation).
 * - Deleting a vault's wrapped DEKs makes its history unreadable (crypto-shredding).
 */

export const KEY_LEN = 32;
const IV_LEN = 12;

export interface Kek {
  id: number;
  key: CryptoKey;
}

export interface Keyring {
  current: Kek;
  byId(id: number): Kek | undefined;
  ids: number[];
}

/** Parses `"<id>:<base64 32 bytes>,..."` (the `VAULT_KEYRING` secret). */
export async function parseKeyring(spec: string): Promise<Keyring> {
  const entries = spec.split(",").map((s) => s.trim()).filter(Boolean);
  if (!entries.length) throw new Error("VAULT_KEYRING is empty");
  const keks: Kek[] = [];
  for (const e of entries) {
    const i = e.indexOf(":");
    const id = Number(e.slice(0, i));
    const raw = unb64(e.slice(i + 1));
    if (!Number.isInteger(id) || id < 1) throw new Error(`Bad KEK id in VAULT_KEYRING: ${e.slice(0, i)}`);
    if (raw.length !== KEY_LEN) throw new Error(`KEK ${id} must be ${KEY_LEN} bytes`);
    if (keks.some((k) => k.id === id)) throw new Error(`Duplicate KEK id ${id}`);
    keks.push({ id, key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]) });
  }
  keks.sort((a, b) => a.id - b.id);
  const map = new Map(keks.map((k) => [k.id, k]));
  return { current: keks[keks.length - 1], byId: (id) => map.get(id), ids: keks.map((k) => k.id) };
}

export const randomKey = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(KEY_LEN));
/** A fresh keyring spec entry, for `vault keygen`. */
export const newKekSpec = (id: number) => `${id}:${b64(randomKey())}`;

export interface WrappedDek {
  version: number;
  kekId: number;
  /** base64(iv ‖ ciphertext) */
  wrapped: string;
}

const dekAad = (vaultId: string, version: number) => utf8.encode(`archymedes-vault-dek:${vaultId}:${version}`);

export async function wrapDek(ring: Keyring, vaultId: string, version: number, dek: Uint8Array<ArrayBuffer>): Promise<WrappedDek> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: dekAad(vaultId, version) }, ring.current.key, dek));
  return { version, kekId: ring.current.id, wrapped: b64(concat(iv, ct)) };
}

export async function unwrapDek(ring: Keyring, vaultId: string, w: WrappedDek): Promise<Uint8Array<ArrayBuffer>> {
  const kek = ring.byId(w.kekId);
  if (!kek) throw new Error(`KEK ${w.kekId} is not in the keyring: this vault cannot be opened.`);
  const raw = unb64(w.wrapped);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, IV_LEN), additionalData: dekAad(vaultId, w.version) }, kek.key, raw.subarray(IV_LEN));
  return new Uint8Array(pt);
}

/** Re-wraps a DEK under the current KEK (rotation) without touching any sealed data. */
export async function rewrapDek(ring: Keyring, vaultId: string, w: WrappedDek): Promise<WrappedDek> {
  return wrapDek(ring, vaultId, w.version, await unwrapDek(ring, vaultId, w));
}

export interface Sealed {
  nonce: string;
  ct: string;
}

/** A vault's open data key. Plaintext only in memory. */
export class Sealer {
  private constructor(
    readonly version: number,
    private readonly key: CryptoKey,
    private readonly mac: CryptoKey,
  ) {}

  static async from(version: number, raw: Uint8Array<ArrayBuffer>): Promise<Sealer> {
    return new Sealer(
      version,
      await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]),
      await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    );
  }

  /** A keyed, stable token for an index (blind index): equal inputs match, the input cannot be read back. */
  async blind(s: string): Promise<string> {
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", this.mac, utf8.encode(`archymedes-blind:${s}`)));
    return Array.from(sig.subarray(0, 16), (x) => x.toString(16).padStart(2, "0")).join("");
  }

  async seal(plain: Uint8Array, aad: string): Promise<{ nonce: Uint8Array; ct: Uint8Array }> {
    const nonce = crypto.getRandomValues(new Uint8Array(IV_LEN));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: utf8.encode(aad) }, this.key, plain as Uint8Array<ArrayBuffer>));
    return { nonce, ct };
  }

  async open(nonce: Uint8Array, ct: Uint8Array, aad: string): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce as Uint8Array<ArrayBuffer>, additionalData: utf8.encode(aad) }, this.key, ct as Uint8Array<ArrayBuffer>));
  }

  async sealJson(v: unknown, aad: string): Promise<Sealed> {
    const { nonce, ct } = await this.seal(utf8.encode(JSON.stringify(v)), aad);
    return { nonce: b64(nonce), ct: b64(ct) };
  }

  async openJson<T>(s: Sealed, aad: string): Promise<T> {
    return JSON.parse(new TextDecoder().decode(await this.open(unb64(s.nonce), unb64(s.ct), aad))) as T;
  }
}
