/** The longest edge of an uploaded photo. Enough to see a wrapped gift, small enough for a phone connection. */
export const MAX_PHOTO_EDGE = 1600;
const JPEG_QUALITY = 0.82;

/** The most the server accepts; a photo this small and already JPEG or WebP can be uploaded without shrinking it. */
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Whether a file the browser could not decode is still fit to upload as it is. */
export function usableAsIs(file: { type: string; size: number }): boolean {
  return (file.type === "image/jpeg" || file.type === "image/webp") && file.size > 0 && file.size <= MAX_UPLOAD_BYTES;
}

/** The size a photo is scaled to: its long edge becomes at most 1600 px, proportions kept, never enlarged. */
export function fitWithin(width: number, height: number, max = MAX_PHOTO_EDGE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error("photo has no size");
  }
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * Shrinks a photo taken on a phone to a JPEG of about 1600 px before it is uploaded. The browser does the decoding,
 * which is how iPhone HEIC photos and Android JPEGs both end up as ordinary JPEG. The camera's rotation is applied,
 * and the re-encoding drops location and other metadata. Safari cannot encode WebP, so JPEG is used everywhere.
 */
export async function resizePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas is not available");
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error("the photo could not be compressed");
    return blob;
  } finally {
    bitmap.close();
  }
}
