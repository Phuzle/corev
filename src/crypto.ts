import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// AES-256-GCM. Sealed values look like "v1.<iv b64url>.<ciphertext+tag b64url>".
// `aad` binds a value to where it belongs (e.g. the tenant and secret name), so a
// sealed value copied into another row or tenant fails to open.

const VERSION = "v1";

export function newKey(): Buffer {
  return randomBytes(32);
}

export function seal(key: Buffer, plain: string | Uint8Array, aad = ""): string {
  if (key.length !== 32) throw new Error("key must be 32 bytes");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(typeof plain === "string" ? Buffer.from(plain) : plain), c.final(), c.getAuthTag()]);
  return `${VERSION}.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

export function open(key: Buffer, sealed: string, aad = ""): Buffer {
  const [v, ivs, bodys] = sealed.split(".");
  if (v !== VERSION || !ivs || !bodys) throw new Error("not a sealed value");
  const body = Buffer.from(bodys, "base64url");
  if (body.length < 16) throw new Error("sealed value too short");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(ivs, "base64url"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
}

export const openText = (key: Buffer, sealed: string, aad = "") => open(key, sealed, aad).toString("utf8");

/** A tenant's data key, wrapped by the master key and bound to the tenant id. */
export const wrapKey = (kek: Buffer, dek: Buffer, tenant: string) => seal(kek, dek, `dek:${tenant}`);
export const unwrapKey = (kek: Buffer, wrapped: string, tenant: string) => open(kek, wrapped, `dek:${tenant}`);

/** The master key derived from a passphrase (scrypt, ~100 ms). */
export function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase.normalize("NFKC"), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

const CHECK = "corev-vault-check";
/** Stored next to the salt so a wrong passphrase is reported, not discovered later. */
export const makeVerifier = (kek: Buffer) => seal(kek, CHECK, "verifier");
export function checkVerifier(kek: Buffer, verifier: string): boolean {
  try {
    const got = open(kek, verifier, "verifier");
    return got.length === CHECK.length && timingSafeEqual(got, Buffer.from(CHECK));
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
