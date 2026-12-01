import type { AllowedAttachmentMimeType } from "@reprodrop/shared";

/**
 * Detects the real type of an uploaded image from its magic bytes. The client's
 * Content-Type header and filename are ignored.
 */
export function sniffImageType(buf: Buffer): AllowedAttachmentMimeType | null {
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export const EXTENSION_FOR_MIME: Record<AllowedAttachmentMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Reads pixel dimensions from PNG, JPEG or WebP headers. Returns null when unknown. */
export function imageDimensions(
  buf: Buffer,
  type: AllowedAttachmentMimeType,
): { width: number; height: number } | null {
  try {
    if (type === "image/png") {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (type === "image/jpeg") {
      let offset = 2;
      while (offset < buf.length) {
        if (buf[offset] !== 0xff) return null;
        const marker = buf[offset + 1]!;
        const length = buf.readUInt16BE(offset + 2);
        // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC) carry the frame size.
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
        }
        offset += 2 + length;
      }
      return null;
    }
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (chunk === "VP8 ") {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  } catch {
    return null;
  }
}
