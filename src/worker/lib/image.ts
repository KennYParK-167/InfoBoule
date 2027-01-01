import { inspectJpeg } from "./jpeg";

export interface DetectedImage {
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
  width: number | null;
  height: number | null;
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

/**
 * Détecte le vrai format d'une image à partir de sa signature binaire (le nom de
 * fichier et le Content-Type déclaré ne sont jamais utilisés comme preuve).
 */
export function detectImage(bytes: Uint8Array): DetectedImage | null {
  // JPEG
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const info = inspectJpeg(bytes);
    if (!info) return null;
    return { mime: "image/jpeg", ext: "jpg", width: info.width, height: info.height };
  }

  // PNG : signature 8 octets + chunk IHDR
  if (
    startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) &&
    bytes.length >= 24 &&
    ascii(bytes, 12, 4) === "IHDR"
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width < 1 || height < 1 || width > 16384 || height > 16384) return null;
    return { mime: "image/png", ext: "png", width, height };
  }

  // WebP : conteneur RIFF + chunk VP8 / VP8L / VP8X
  if (bytes.length >= 30 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    const chunk = ascii(bytes, 12, 4);
    if (chunk === "VP8X") {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      if (width > 16384 || height > 16384) return null;
      return { mime: "image/webp", ext: "webp", width, height };
    }
    if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
      const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
      if (width < 1 || height < 1) return null;
      return { mime: "image/webp", ext: "webp", width, height };
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits =
        (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0;
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      return { mime: "image/webp", ext: "webp", width, height };
    }
    return { mime: "image/webp", ext: "webp", width: null, height: null };
  }

  return null;
}
