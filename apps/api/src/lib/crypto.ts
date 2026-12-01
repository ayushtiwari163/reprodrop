import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/** URL-safe random token with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hmac(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Authenticated encryption for integration credentials (OAuth access and refresh tokens).
 *
 * Envelope: `v1.<keyId>.<iv>.<authTag>.<ciphertext>` (base64url parts)
 *   - AES-256-GCM, a fresh 96-bit IV per value
 *   - keyId = first 8 hex chars of SHA-256(key), so values encrypted with a previous
 *     key can still be decrypted during key rotation (ENCRYPTION_KEY_PREVIOUS)
 *   - the integration id is bound as additional authenticated data, so a ciphertext
 *     copied onto another row fails to decrypt
 */
export class TokenCipher {
  private readonly keys = new Map<string, Buffer>();
  private readonly currentKeyId: string;

  constructor(currentKeyBase64: string, previousKeysBase64: string[] = []) {
    const current = TokenCipher.decodeKey(currentKeyBase64);
    this.currentKeyId = TokenCipher.keyId(current);
    this.keys.set(this.currentKeyId, current);
    for (const previous of previousKeysBase64) {
      const key = TokenCipher.decodeKey(previous);
      this.keys.set(TokenCipher.keyId(key), key);
    }
  }

  private static decodeKey(base64: string): Buffer {
    const key = Buffer.from(base64, "base64");
    if (key.length !== 32) throw new Error("Encryption keys must be 32 bytes (base64-encoded).");
    return key;
  }

  private static keyId(key: Buffer): string {
    return createHash("sha256").update(key).digest("hex").slice(0, 8);
  }

  encrypt(plaintext: string, associatedData: string): string {
    const key = this.keys.get(this.currentKeyId)!;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(associatedData));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      "v1",
      this.currentKeyId,
      iv.toString("base64url"),
      tag.toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(".");
  }

  decrypt(envelope: string, associatedData: string): string {
    const [version, keyId, iv, tag, ciphertext] = envelope.split(".");
    if (version !== "v1" || !keyId || !iv || !tag || ciphertext === undefined) {
      throw new Error("Unrecognised encrypted value.");
    }
    const key = this.keys.get(keyId);
    if (!key) throw new Error("Encrypted with an unknown key. Was ENCRYPTION_KEY changed?");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(associatedData));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }

  /** True when the value was encrypted with an older key and should be re-encrypted. */
  needsRotation(envelope: string): boolean {
    return envelope.split(".")[1] !== this.currentKeyId;
  }
}

/**
 * Signed, expiring URLs for attachments. The signature covers the resource id and
 * expiry, so links can't be altered to reach another file or live longer.
 */
export function signResource(secret: string, resourceId: string, expiresAtUnix: number): string {
  return hmac(secret, `attachment:${resourceId}:${expiresAtUnix}`);
}

export function verifyResourceSignature(
  secret: string,
  resourceId: string,
  expiresAtUnix: number,
  signature: string,
  nowUnix = Math.floor(Date.now() / 1000),
): boolean {
  if (!Number.isFinite(expiresAtUnix) || expiresAtUnix < nowUnix) return false;
  return safeEqual(signResource(secret, resourceId, expiresAtUnix), signature);
}
