/**
 * Encryption at rest for free-text context (task notes): AES-256-GCM, one key per
 * workspace derived with HKDF-SHA-256 from a master key that never sits in the
 * workspace store. A stolen store or backup without the key reveals only who added
 * a note and when. Uses WebCrypto, so it runs the same in browsers and Workers.
 */

export interface Sealed {
  v: 1;
  alg: "A256GCM";
  /** Key id: which master key and workspace the note was sealed under. */
  kid: string;
  iv: string;
  ct: string;
}

export interface Vault {
  kid: string;
  seal(plain: string): Promise<Sealed>;
  open(s: Sealed): Promise<string>;
}

export type VaultProvider = (tenantId: string) => Promise<Vault>;

const enc = new TextEncoder();
const dec = new TextDecoder();
/** Base64 in slices: spreading a large array into one call overflows the stack. */
function b64(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function fingerprint(raw: Uint8Array<ArrayBuffer>): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return Array.from(h.slice(0, 4), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** A provider deriving a separate AES-256-GCM key per workspace from 32 master-key bytes. */
export function vaultProvider(masterKey: Uint8Array): VaultProvider {
  if (masterKey.length < 32) throw new Error("Master key must be at least 32 bytes");
  const master = new Uint8Array(masterKey);
  const base = crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveKey"]);
  const fp = fingerprint(master);
  const cache = new Map<string, Promise<Vault>>();
  return (tenantId) => {
    let v = cache.get(tenantId);
    if (!v) {
      v = (async () => {
        const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("archymedes-context-v1"), info: enc.encode(tenantId) }, await base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        const kid = `${await fp}:${tenantId}`;
        const aad = enc.encode(kid);
        return {
          kid,
          async seal(plain: string): Promise<Sealed> {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, enc.encode(plain)));
            return { v: 1, alg: "A256GCM", kid, iv: b64(iv), ct: b64(ct) };
          },
          async open(s: Sealed): Promise<string> {
            if (s.kid !== kid) throw new Error("This note was sealed with a different key.");
            return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(s.iv), additionalData: aad }, key, unb64(s.ct)));
          },
        };
      })();
      cache.set(tenantId, v);
    }
    return v;
  };
}

/** A provider keyed by a deployment secret (any length), hashed into a 32-byte master key. */
export function vaultFromSecret(secret: string): VaultProvider {
  const ready = crypto.subtle.digest("SHA-256", enc.encode(`archymedes-context-v1:${secret}`)).then((b) => vaultProvider(new Uint8Array(b)));
  return async (tenantId) => (await ready)(tenantId);
}

export const randomMasterKey = (): string => b64(crypto.getRandomValues(new Uint8Array(32)));
export const masterKeyBytes = (s: string): Uint8Array => unb64(s);
