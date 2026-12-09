import { describe, expect, it } from "vitest";
import { newSeed } from "./draw-seed";

describe("a new draw seed", () => {
  it("is two words and four digits, so it can be read out to a group", () => {
    expect(newSeed(() => 0)).toBe("amber-bell-0000");
    for (let i = 0; i < 200; i++) expect(newSeed()).toMatch(/^[a-z]{3,6}-[a-z]{3,7}-\d{4}$/);
  });

  it("is never longer than 19 characters, which fits a 320px phone", () => {
    // Every pair of words: ask for each word index in turn.
    for (let first = 0; first < 12; first++) {
      for (let second = 0; second < 12; second++) {
        const picks = [9999, first, second];
        expect(newSeed(() => picks.shift()!).length).toBeLessThanOrEqual(19);
      }
    }
  });

  it("is never the one it replaces", () => {
    const picks = [0, 0, 0, 1, 0, 0];
    expect(newSeed(() => picks.shift()!, "amber-bell-0000")).toBe("amber-bell-0001");
  });
});
