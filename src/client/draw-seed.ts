const FIRST = ["amber", "bright", "cedar", "cosy", "frosty", "ginger", "holly", "maple", "merry", "pine", "snowy", "velvet"];
const SECOND = ["bell", "bow", "candle", "cocoa", "comet", "drum", "lantern", "mitten", "ribbon", "robin", "sleigh", "star"];

/** A random whole number from 0 up to, not including, `below`. */
type Random = (below: number) => number;

const secureRandom: Random = (below) => crypto.getRandomValues(new Uint32Array(1))[0]! % below;

/**
 * A seed the host can read out to the group, such as "pine-lantern-0412". It is only a suggestion: the server records
 * whatever seed the draw is run with. Never returns `previous`, so "Pick a new seed" always changes something.
 */
export function newSeed(random: Random = secureRandom, previous?: string): string {
  const digits = String(random(10_000)).padStart(4, "0");
  const seed = `${FIRST[random(FIRST.length)]}-${SECOND[random(SECOND.length)]}-${digits}`;
  return seed === previous ? newSeed(random, previous) : seed;
}
