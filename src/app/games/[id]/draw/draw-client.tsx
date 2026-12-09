"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { newSeed } from "@/client/draw-seed";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { LockIcon, RefreshIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { Banner, Stat } from "@/ui/status";

/** What GET /api/games/[id]/draw answers. The server decides whether the draw is blocked. */
type DrawStatus = {
  version: number;
  players: number;
  gifts: number;
  blocked: "no-players" | "fewer-gifts-than-players" | null;
  seed: string | null;
};
type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; status: DrawStatus };

const STALE = "The game changed since you opened this screen. Check the counts, then run the draw again.";
const NOT_RUN = "The draw did not run. Try again.";
const OFFLINE = "We could not reach the server. Check your connection and try again.";

function whyBlocked({ blocked, players, gifts }: DrawStatus): string {
  if (blocked === "no-players") return "No player has joined and chosen a display name yet.";
  const short = players - gifts;
  return `There ${short === 1 ? "is 1 fewer gift" : `are ${short} fewer gifts`} than players.`;
}

export function DrawClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [seed, setSeed] = useState("");
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  /** True when the draw ran from this screen, so focus moves to the new heading. */
  const [ranHere, setRanHere] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/games/${gameId}/draw`, { cache: "no-store" });
      if (response.status === 401) return setView({ kind: "signed-out" });
      if (response.status === 404) return setView({ kind: "missing" });
      if (!response.ok) return setView({ kind: "failed" });
      const status: DrawStatus = await response.json();
      // Made here, not on the server's first render, and kept when the counts are fetched again.
      setSeed((current) => current || newSeed());
      setView({ kind: "ready", status });
    } catch {
      setView({ kind: "failed" });
    }
  }, [gameId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Opening the question puts focus on the safe answer; closing it returns focus to the button that opened it.
  const notYet = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) notYet.current?.focus();
    else if (wasAsking.current) opener.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  const focusOnArrival = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);

  async function run(version: number) {
    if (running) return;
    setRunning(true);
    setError("");
    try {
      const response = await fetch(`/api/games/${gameId}/draw`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seed, version }),
      });
      if (response.ok) {
        setRanHere(true);
      } else {
        const body: { error?: string } = await response.json().catch(() => ({}));
        // These are explained by what the screen shows once it has the latest state.
        const shownByReload = ["already-drawn", "fewer-gifts-than-players", "no-players", "not-found", "not-signed-in"];
        if (!shownByReload.includes(body.error ?? "")) setError(body.error === "stale-version" ? STALE : NOT_RUN);
      }
    } catch {
      setError(OFFLINE);
    }
    // Whatever happened, show what the server now says: a lost reply may hide a draw that did run.
    await load();
    setAsking(false);
    setRunning(false);
  }

  if (view.kind !== "ready") {
    return (
      <PageShell>
        {view.kind === "loading" && <p role="status">Loading…</p>}
        {view.kind === "signed-out" && (
          <>
            <p>Log in as the host to run the draw.</p>
            <LinkButton href="/login" variant="primary">
              Log in
            </LinkButton>
          </>
        )}
        {view.kind === "missing" && <p>We could not find that game.</p>}
        {view.kind === "failed" && (
          <>
            <p role="alert">We could not load this game.</p>
            <Button onClick={() => void load()}>Try again</Button>
          </>
        )}
      </PageShell>
    );
  }

  const { status } = view;
  const drawn = status.seed !== null;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>}>
      <div className="we-stack" style={{ gap: 10 }}>
        {drawn ? (
          <h1 key="drawn" ref={ranHere ? focusOnArrival : undefined} tabIndex={-1} className="we-display we-page-title">
            The draw has run
          </h1>
        ) : (
          <>
            <h1 className="we-display we-page-title">Run the draw</h1>
            <p className="we-muted" style={{ margin: 0, maxWidth: 320 }}>
              The draw sets the turn order and gives every gift a draw position.
            </p>
          </>
        )}
      </div>

      <div className="we-stats">
        <Stat label="Players" value={status.players} />
        <Stat label="Gifts with photos" value={status.gifts} />
      </div>

      {drawn ? (
        <Banner tone="ok">The game is in progress.</Banner>
      ) : status.blocked ? null : (
        <Banner tone="ok">Every player can get a gift. You can run the draw.</Banner>
      )}

      <Card>
        <div className="we-stack" style={{ gap: 10 }}>
          <label htmlFor="seed" style={{ fontSize: 14, fontWeight: 600 }}>
            Draw seed
          </label>
          <input id="seed" type="text" readOnly value={status.seed ?? seed} className="we-seed we-seed-field" />
          <p className="we-small we-muted" style={{ margin: 0 }}>
            {drawn ? "Read it out to the group. " : "Read it out to the group after the draw. "}
            The same seed always gives the same order.
          </p>
          {!drawn && (
            <Button style={{ alignSelf: "flex-start" }} onClick={() => setSeed((current) => newSeed(undefined, current))}>
              <RefreshIcon />
              Pick a new seed
            </Button>
          )}
        </div>
      </Card>

      {!drawn && (
        <>
          <ul role="list" className="we-facts we-muted">
            <li>
              <LockIcon />
              <span>Display names lock when you run the draw.</span>
            </li>
            <li>
              <LockIcon />
              <span>Each gift&apos;s draw position is permanent. Spare gifts are fine.</span>
            </li>
          </ul>

          <div className="we-foot-action we-stack">
            {error && (
              <p role="alert" style={{ margin: 0, fontWeight: 600 }}>
                {error}
              </p>
            )}
            {status.blocked ? (
              <BlockedButton why={whyBlocked(status)}>Run the draw</BlockedButton>
            ) : asking ? (
              <Card className="we-confirm" labelledBy="confirm-title">
                <div className="we-stack">
                  <h2 id="confirm-title" className="we-title" style={{ fontSize: 22, color: "var(--b900)" }}>
                    Run the draw now?
                  </h2>
                  <p className="we-muted" style={{ margin: 0, fontSize: 14 }}>
                    Names lock and every gift&apos;s draw position becomes permanent. This can&apos;t be undone.
                  </p>
                  <div className="we-confirm-actions">
                    <Button ref={notYet} onClick={() => !running && setAsking(false)}>
                      Not yet
                    </Button>
                    <Button variant="primary" aria-disabled={running} onClick={() => void run(status.version)}>
                      {running ? "Running…" : "Yes, run it"}
                    </Button>
                  </div>
                </div>
              </Card>
            ) : (
              <Button
                ref={opener}
                variant="primary"
                onClick={() => {
                  setError("");
                  setAsking(true);
                }}
              >
                Run the draw
              </Button>
            )}
          </div>
        </>
      )}
    </PageShell>
  );
}
