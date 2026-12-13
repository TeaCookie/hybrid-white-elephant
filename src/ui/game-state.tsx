import type { GameState } from "@/server/game-roster";

/** Where a game has got to. The words carry it; the fill only reinforces them. */
const CHIPS: Record<GameState, { className: string; word: string }> = {
  "before-draw": { className: "we-chip we-chip-unopened", word: "Before the draw" },
  "in-play": { className: "we-chip we-chip-now", word: "In play" },
  finished: { className: "we-chip we-chip-locked", word: "Finished" },
};

export function GameStateChip({ state }: { state: GameState }) {
  return (
    <span className={CHIPS[state].className} style={{ alignSelf: "flex-start" }}>
      {CHIPS[state].word}
    </span>
  );
}
