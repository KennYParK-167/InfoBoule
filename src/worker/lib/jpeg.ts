import decodeJpeg from "@jsquash/jpeg/decode";
import encodeJpeg from "@jsquash/jpeg/encode";

/** Taille maximale acceptée pour un avatar (cahier des charges : 1 Mo). */
export const AVATAR_MAX_BYTES = 1024 * 1024;

export interface JpegInfo {
  width: number;
  height: number;
}

export interface RawImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type EncodeInput = Parameters<typeof encodeJpeg>[0];

function asEncodeInput(image: RawImage): EncodeInput {
  return image as unknown as EncodeInput;
}

/**
 * Vérifie la vraie signature binaire et lit les dimensions depuis les marqueurs SOF.
 * Refuse tout fichier qui n'est pas réellement un JPEG (extension ou Content-Type
 * falsifiés, fichier tronqué, dimensions absurdes).
 */
export function inspectJpeg(bytes: Uint8Array): JpegInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1]!;
    // Saut des octets de remplissage FF.
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1]!;
    }
    offset += 2;

    // Marqueurs sans segment de longueur.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null; // EOI ou début de scan sans en-tête SOF

    if (offset + 2 > bytes.length) return null;
    const segmentLength = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segmentLength < 7) return null;
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      if (width < 1 || height < 1 || width > 8192 || height > 8192) return null;
      return { width, height };
    }

    offset += segmentLength;
  }
  return null;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface ReencodedJpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * Décode puis réencode l'image avec mozjpeg (WASM). Le réencodage supprime les
 * charges utiles cachées (métadonnées, commentaires, données après EOI) et
 * garantit que le fichier stocké est bien un JPEG produit par nos soins.
 */
export async function reencodeJpeg(bytes: Uint8Array, quality = 82): Promise<ReencodedJpeg> {
  const decoded = await decodeJpeg(toArrayBuffer(bytes));
  const raw: RawImage = {
    data: decoded.data,
    width: decoded.width,
    height: decoded.height,
  };
  if (raw.width < 1 || raw.height < 1 || raw.width > 8192 || raw.height > 8192) {
    throw new Error("JPEG_DIMENSIONS_INVALID");
  }
  const encoded = await encodeJpeg(asEncodeInput(raw), {
    quality,
    baseline: true,
    progressive: false,
    auto_subsample: true,
  });
  return { bytes: new Uint8Array(encoded), width: raw.width, height: raw.height };
}

/** Génère un JPEG de test (dégradé) pour le benchmark local de réencodage. */
export async function createBenchmarkJpeg(width = 320, height = 240): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = (x * 255) / width;
      data[i + 1] = (y * 255) / height;
      data[i + 2] = ((x + y) * 127) / (width + height);
      data[i + 3] = 255;
    }
  }
  const encoded = await encodeJpeg(asEncodeInput({ data, width, height }), { quality: 85 });
  return new Uint8Array(encoded);
}

/** Décode un JPEG en pixels RGBA bruts (WASM jsquash). */
export async function decodeRawJpeg(bytes: Uint8Array): Promise<RawImage> {
  const decoded = await decodeJpeg(toArrayBuffer(bytes));
  return { data: decoded.data, width: decoded.width, height: decoded.height };
}

/** Encode des pixels RGBA bruts en JPEG baseline. */
export async function encodeRawJpeg(image: RawImage, quality = 82): Promise<Uint8Array> {
  const encoded = await encodeJpeg(asEncodeInput(image), {
    quality,
    baseline: true,
    progressive: false,
    auto_subsample: true,
  });
  return new Uint8Array(encoded);
}

/**
 * Redimensionne une image RGBA pour que son plus grand côté ne dépasse pas
 * `maxDimension` (échantillonnage bilinéaire). Retourne l'image d'origine si
 * elle est déjà assez petite.
 */
export function resizeRawImage(image: RawImage, maxDimension: number): RawImage {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxDimension) return image;
  const scale = maxDimension / longest;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  const src = image.data;
  const sw = image.width;
  const sh = image.height;
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(sh - 1, ((y + 0.5) * sh) / height - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(sw - 1, ((x + 0.5) * sw) / width - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, sx - x0));
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c]! * (1 - wx) + src[i10 + c]! * wx;
        const bottom = src[i01 + c]! * (1 - wx) + src[i11 + c]! * wx;
        out[o + c] = top * (1 - wy) + bottom * wy;
      }
    }
  }
  return { data: out, width, height };
}
