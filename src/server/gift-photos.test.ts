import { describe, expect, it } from "vitest";
import { heic, jpeg, png, webp } from "../../tests/photo-fixtures";
import { MAX_PHOTO_BYTES, sniffPhotoType } from "./gift-photos";

describe("recognising a photo from its bytes", () => {
  it("accepts JPEG and WebP, whatever the upload claimed to be", () => {
    expect(sniffPhotoType(jpeg())).toBe("image/jpeg");
    expect(sniffPhotoType(webp())).toBe("image/webp");
  });

  it("refuses HEIC, PNG, text and empty files: phones convert to JPEG or WebP before upload", () => {
    expect(sniffPhotoType(heic())).toBeNull();
    expect(sniffPhotoType(png())).toBeNull();
    expect(sniffPhotoType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffPhotoType(new Uint8Array())).toBeNull();
    expect(sniffPhotoType(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it("refuses a RIFF file that is not WebP", () => {
    expect(sniffPhotoType(new Uint8Array([...Array.from("RIFF", (c) => c.charCodeAt(0)), 4, 0, 0, 0, ...Array.from("WAVE", (c) => c.charCodeAt(0)), 0, 0]))).toBeNull();
  });

  it("allows a 1600 px photo with room to spare but stays under a serverless request limit", () => {
    expect(MAX_PHOTO_BYTES).toBeGreaterThanOrEqual(2 * 1024 * 1024);
    expect(MAX_PHOTO_BYTES).toBeLessThan(4.5 * 1024 * 1024);
  });
});
