import { describe, expect, it } from "vitest";
import { fitWithin, MAX_PHOTO_EDGE, usableAsIs } from "./photo-resize";

describe("fitWithin", () => {
  it("scales a large landscape photo so its long edge is 1600 px, keeping the proportions", () => {
    expect(MAX_PHOTO_EDGE).toBe(1600);
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
  });

  it("scales a large portrait photo by its height", () => {
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
  });

  it("never enlarges a photo that is already small enough", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it("keeps a very thin photo at least one pixel wide", () => {
    expect(fitWithin(20000, 10)).toEqual({ width: 1600, height: 1 });
  });

  it("refuses sizes that are not positive whole numbers", () => {
    expect(() => fitWithin(0, 100)).toThrow();
    expect(() => fitWithin(100, -1)).toThrow();
    expect(() => fitWithin(Number.NaN, 100)).toThrow();
  });
});

describe("usableAsIs", () => {
  it("accepts a small JPEG or WebP", () => {
    expect(usableAsIs({ type: "image/jpeg", size: 500_000 })).toBe(true);
    expect(usableAsIs({ type: "image/webp", size: 500_000 })).toBe(true);
  });

  it("refuses HEIC, an unknown type, an empty file and one over the server's limit", () => {
    expect(usableAsIs({ type: "image/heic", size: 500_000 })).toBe(false);
    expect(usableAsIs({ type: "", size: 500_000 })).toBe(false);
    expect(usableAsIs({ type: "image/jpeg", size: 0 })).toBe(false);
    expect(usableAsIs({ type: "image/jpeg", size: 5 * 1024 * 1024 })).toBe(false);
  });
});
