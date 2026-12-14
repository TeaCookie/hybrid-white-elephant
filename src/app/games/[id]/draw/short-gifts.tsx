import { useId, type ReactNode } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { Card } from "@/ui/page-shell";
import { WarnBanner } from "@/ui/status";

/** Says the draw is blocked because gifts are short, by how many, and offers registering more. */
export function ShortGiftsWarning({ gameId, players, gifts }: { gameId: string; players: number; gifts: number }) {
  const missing = players - gifts;
  const one = missing === 1;
  return (
    <>
      <WarnBanner title="The draw is blocked">
        There {one ? "is 1 fewer gift" : `are ${missing} fewer gifts`} than players, so {one ? "1 player" : `${missing} players`} would end
        up with no gift. Register {one ? "1 more gift" : `${missing} more gifts`}, or run the draw anyway.
      </WarnBanner>
      <div>
        <LinkButton href={`/games/${gameId}/gifts`}>Register more gifts</LinkButton>
      </div>
    </>
  );
}

/**
 * The knowing override: a box to tick, then the button. Until the box is ticked the button stays reachable by keyboard
 * (aria-disabled, never disabled), does nothing, and points at the words that say how to turn it on.
 */
export function RunAnyway({
  acknowledged,
  running,
  failure,
  onAcknowledge,
  onRun,
}: {
  acknowledged: boolean;
  running: boolean;
  /** Why the last try did not run, shown by the button. */
  failure: ReactNode;
  onAcknowledge: (acknowledged: boolean) => void;
  onRun: () => void;
}) {
  const hintId = useId();
  return (
    <>
      <Card labelledBy="run-anyway-title">
        <div className="we-stack" style={{ gap: 10 }}>
          <h2 id="run-anyway-title" className="we-title" style={{ fontSize: 18 }}>
            Run it anyway
          </h2>
          <label className="we-ack">
            <input type="checkbox" checked={acknowledged} onChange={(event) => !running && onAcknowledge(event.target.checked)} />
            <span>I know there are fewer gifts than players, and I want to run the draw.</span>
          </label>
          <p className="we-small we-muted" style={{ margin: 0 }}>
            Players without a gift still get a turn. Names lock and draw positions become permanent.
          </p>
        </div>
      </Card>
      <div className="we-foot-action we-stack" style={{ gap: 8 }}>
        {failure}
        <Button
          variant="primary"
          className={acknowledged ? undefined : "we-btn-disabled"}
          aria-disabled={!acknowledged || running}
          aria-describedby={hintId}
          onClick={() => acknowledged && !running && onRun()}
        >
          {running ? "Running…" : "Run the draw anyway"}
        </Button>
        <p id={hintId} role="status" className="we-small we-muted" style={{ margin: 0, textAlign: "center" }}>
          {acknowledged ? "Ready. This cannot be undone." : "Tick the box above to turn this on."}
        </p>
      </div>
    </>
  );
}
