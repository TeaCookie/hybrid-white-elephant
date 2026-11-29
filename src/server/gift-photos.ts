/** Largest photo the server accepts. A 1600 px JPEG or WebP is well under this; it stays below a serverless request limit. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** How long a signed photo URL works. */
export const PHOTO_URL_MS = 15 * 60 * 1000;

export type PhotoType = "image/jpeg" | "image/webp";

const startsWith = (bytes: Uint8Array, offset: number, text: string) =>
  bytes.length >= offset + text.length && [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));

/**
 * The type of a photo judged by its first bytes, never by what the upload claimed. Phones resize and convert
 * to JPEG or WebP (HEIC included) before uploading, so only those two are accepted.
 */
export function sniffPhotoType(bytes: Uint8Array): PhotoType | null {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (startsWith(bytes, 0, "RIFF") && startsWith(bytes, 8, "WEBP")) return "image/webp";
  return null;
}

/** The file extension a stored photo's key ends with. */
export function photoExtension(type: PhotoType): "jpg" | "webp" {
  return type === "image/webp" ? "webp" : "jpg";
}
