import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { redactUrlForLogs } from "../app";
import { encodePng } from "../seed";
import { TokenCipher, signResource, verifyResourceSignature } from "./crypto";
import { imageDimensions, sniffImageType } from "./files";
import { hashPassword, verifyPassword } from "./password";
import { can } from "./permissions";

const key = () => randomBytes(32).toString("base64");

describe("TokenCipher", () => {
  it("round-trips and binds ciphertext to its row", () => {
    const cipher = new TokenCipher(key());
    const sealed = cipher.encrypt("refresh-token-value", "integration-1");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("refresh-token-value");
    expect(cipher.decrypt(sealed, "integration-1")).toBe("refresh-token-value");
    expect(() => cipher.decrypt(sealed, "integration-2")).toThrow();
  });

  it("detects tampering", () => {
    const cipher = new TokenCipher(key());
    const parts = cipher.encrypt("secret", "a").split(".");
    parts[4] = Buffer.from("tampered").toString("base64url");
    expect(() => cipher.decrypt(parts.join("."), "a")).toThrow();
  });

  it("supports key rotation", () => {
    const oldKey = key();
    const sealed = new TokenCipher(oldKey).encrypt("secret", "a");
    const rotated = new TokenCipher(key(), [oldKey]);
    expect(rotated.decrypt(sealed, "a")).toBe("secret");
    expect(rotated.needsRotation(sealed)).toBe(true);
    expect(() => new TokenCipher(key()).decrypt(sealed, "a")).toThrow(/unknown key/);
  });

  it("rejects keys of the wrong length", () => {
    expect(() => new TokenCipher(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("signed resource URLs", () => {
  it("verifies signatures and expiry", () => {
    const now = 1_800_000_000;
    const sig = signResource("s".repeat(40), "file-1", now + 60);
    expect(verifyResourceSignature("s".repeat(40), "file-1", now + 60, sig, now)).toBe(true);
    expect(verifyResourceSignature("s".repeat(40), "file-2", now + 60, sig, now)).toBe(false);
    expect(verifyResourceSignature("s".repeat(40), "file-1", now + 61, sig, now)).toBe(false);
    expect(verifyResourceSignature("s".repeat(40), "file-1", now + 60, sig, now + 120)).toBe(false);
    expect(verifyResourceSignature("other-secret".repeat(4), "file-1", now + 60, sig, now)).toBe(
      false,
    );
  });
});

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword("correct horse battery staple");
    const b = await hashPassword("correct horse battery staple");
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery staple", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("image sniffing", () => {
  it("identifies images by content and reads dimensions", () => {
    const png = encodePng(7, 5, () => [0, 0, 0]);
    expect(sniffImageType(png)).toBe("image/png");
    expect(imageDimensions(png, "image/png")).toEqual({ width: 7, height: 5 });
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(Buffer.from("RIFF0000WEBPVP8 ", "ascii"))).toBe("image/webp");
    expect(sniffImageType(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImageType(Buffer.from("GIF89a"))).toBeNull();
  });
});

describe("permissions", () => {
  it("lets admins do everything and members triage", () => {
    expect(can("owner", "settings:manage")).toBe(true);
    expect(can("admin", "integration:manage")).toBe(true);
    expect(can("member", "integration:manage")).toBe(false);
    expect(can("member", "audit:read")).toBe(false);
    expect(can("member", "report:update")).toBe(true);
    expect(can("member", "report:jira")).toBe(true);
    expect(can("member", "report:delete")).toBe(false);
    expect(can("member", "report:delete", { isReporter: true })).toBe(true);
  });
});

describe("log redaction", () => {
  it("drops share tokens, signatures and OAuth codes from logged URLs", () => {
    expect(redactUrlForLogs("/api/public/share/abcDEF123456789012345")).toBe(
      "/api/public/share/[token]",
    );
    expect(redactUrlForLogs("/api/attachments/x?exp=1&sig=abc")).toBe(
      "/api/attachments/x?exp=…&sig=…",
    );
    expect(redactUrlForLogs("/api/integrations/jira/callback?code=c&state=s")).toBe(
      "/api/integrations/jira/callback?code=…&state=…",
    );
  });
});
