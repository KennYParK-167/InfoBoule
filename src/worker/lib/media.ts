import { ApiError } from "./errors";
import type { DetectedImage } from "./image";
import { decodeRawJpeg, encodeRawJpeg, resizeRawImage, type RawImage } from "./jpeg";

/** Seuil au-delà duquel un JPEG est réencodé pour être allégé. */
const MEDIA_COMPRESS_THRESHOLD = 400 * 1024;
const MEDIA_MAX_DIMENSION = 1920;
const MEDIA_JPEG_QUALITY = 82;
const MEDIA_THUMB_DIMENSION = 480;
const MEDIA_THUMB_QUALITY = 75;

export interface Thumbnail {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface PreparedMedia {
  bytes: Uint8Array;
  mime: DetectedImage["mime"];
  width: number | null;
  height: number | null;
  thumb: Thumbnail | null;
  compressed: boolean;
}

/**
 * Prépare un média avant stockage :
 * - JPEG : décodage (validation réelle), compression si volumineux ou trop grand
 *   (max 1920 px côté le plus long), génération d'une vignette 480 px si pertinent.
 * - PNG / WebP : octets d'origine conservés, aucune vignette.
 */
export async function prepareMedia(bytes: Uint8Array, detected: DetectedImage): Promise<PreparedMedia> {
  if (detected.mime !== "image/jpeg") {
    return {
      bytes,
      mime: detected.mime,
      width: detected.width,
      height: detected.height,
      thumb: null,
      compressed: false,
    };
  }

  let raw: RawImage;
  try {
    raw = await decodeRawJpeg(bytes);
  } catch {
    throw new ApiError(400, "invalid_image", "Image JPEG illisible ou corrompue.");
  }
  if (raw.width < 1 || raw.height < 1 || raw.width > 8192 || raw.height > 8192) {
    throw new ApiError(400, "invalid_image", "Dimensions d'image invalides.");
  }

  const needsResize = Math.max(raw.width, raw.height) > MEDIA_MAX_DIMENSION;
  const needsCompress = bytes.length > MEDIA_COMPRESS_THRESHOLD;
  let storedBytes = bytes;
  let width = raw.width;
  let height = raw.height;
  let compressed = false;

  if (needsResize || needsCompress) {
    try {
      const base = needsResize ? resizeRawImage(raw, MEDIA_MAX_DIMENSION) : raw;
      const encoded = await encodeRawJpeg(base, MEDIA_JPEG_QUALITY);
      if (encoded.length < bytes.length || needsResize) {
        storedBytes = encoded;
        width = base.width;
        height = base.height;
        compressed = true;
      }
    } catch {
      // En cas d'échec d'encodage, on conserve l'original (déjà validé par décodage).
    }
  }

  let thumb: Thumbnail | null = null;
  if (Math.max(raw.width, raw.height) > MEDIA_THUMB_DIMENSION) {
    try {
      const resized = resizeRawImage(raw, MEDIA_THUMB_DIMENSION);
      const thumbBytes = await encodeRawJpeg(resized, MEDIA_THUMB_QUALITY);
      thumb = { bytes: thumbBytes, width: resized.width, height: resized.height };
    } catch {
      thumb = null;
    }
  }

  return {
    bytes: storedBytes,
    mime: "image/jpeg",
    width,
    height,
    thumb,
    compressed,
  };
}
