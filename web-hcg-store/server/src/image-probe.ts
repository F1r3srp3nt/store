/**
 * What an uploaded image really is, read from its own bytes: PNG, JPEG or WebP, and its pixel size. The name and the
 * declared content type are never trusted. SVG, GIF, HEIC and anything else is refused (SVG can carry script).
 */
export type ProbedImage = { contentType: "image/png" | "image/jpeg" | "image/webp"; width: number; height: number };

export function probeImage(b: Buffer): ProbedImage | null {
  // PNG: signature, then IHDR (width, height as big-endian u32).
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString("latin1", 12, 16) === "IHDR") {
    return ok("image/png", b.readUInt32BE(16), b.readUInt32BE(20));
  }
  // JPEG: SOI, then segments until a start-of-frame marker (SOF0–SOF15 except DHT/JPG/DAC).
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (len < 2) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return ok("image/jpeg", b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      }
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP, then VP8 (lossy), VP8L (lossless) or VP8X (extended).
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const chunk = b.toString("latin1", 12, 16);
    if (chunk === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return ok("image/webp", b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return ok("image/webp", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (chunk === "VP8X") return ok("image/webp", (b.readUIntLE(24, 3) & 0xffffff) + 1, (b.readUIntLE(27, 3) & 0xffffff) + 1);
    return null;
  }
  return null;
}

function ok(contentType: ProbedImage["contentType"], width: number, height: number): ProbedImage | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 20000 || height > 20000) return null;
  return { contentType, width, height };
}
