/** Decodes a base64 data URL into a Blob without relying on fetch(). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error("Not a data URL.");
  const [, mime = "application/octet-stream", isBase64, data = ""] = match;
  if (!isBase64) return new Blob([decodeURIComponent(data)], { type: mime });
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function extensionForMime(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

/** Reads width/height from a JPEG or PNG data URL header, for display only. */
export function imageSizeFromDataUrl(dataUrl: string): { width: number; height: number } | null {
  try {
    const comma = dataUrl.indexOf(",");
    // The first ~30 KB is enough to reach the JPEG frame header in typical captures.
    // 40,000 is a multiple of 4, so the slice is always valid base64.
    const binary = atob(dataUrl.slice(comma + 1, comma + 1 + 40_000));
    const byte = (i: number) => binary.charCodeAt(i);
    if (byte(0) === 0x89 && binary.slice(1, 4) === "PNG") {
      const u32 = (i: number) =>
        ((byte(i) << 24) | (byte(i + 1) << 16) | (byte(i + 2) << 8) | byte(i + 3)) >>> 0;
      return { width: u32(16), height: u32(20) };
    }
    if (byte(0) === 0xff && byte(1) === 0xd8) {
      let i = 2;
      while (i + 9 < binary.length) {
        if (byte(i) !== 0xff) return null;
        const marker = byte(i + 1);
        const length = (byte(i + 2) << 8) | byte(i + 3);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return {
            height: (byte(i + 5) << 8) | byte(i + 6),
            width: (byte(i + 7) << 8) | byte(i + 8),
          };
        }
        i += 2 + length;
      }
    }
    return null;
  } catch {
    return null;
  }
}
