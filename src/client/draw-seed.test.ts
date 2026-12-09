import { describe, expect, it } from "vitest";
import { newSeed } from "./draw-seed";

describe("a new draw seed", () => {
  it("is two words and four digits, so it can be read out to a group", () => {
    expect(newSeed(() => 0)).toBe("amber-bell-0000");
    for (let i = 0; i < 200; i++) expect(newSeed()).toMatch(/^[a-z]{3,6}-[a-z]{3,7}-\d{4}$/);
  });

  it("is short enough to show on a 320px phone", () => {
    expect(newSeed((below) => below - 1).length).toBeLessThanOrEqual(18);
  });

  it("is never the one it replaces", () => {
    const picks = [0, 0, 0, 1, 0, 0];
    expect(newSeed(() => picks.shift()!, "amber-bell-0000")).toBe("amber-bell-0001");
  });
});
