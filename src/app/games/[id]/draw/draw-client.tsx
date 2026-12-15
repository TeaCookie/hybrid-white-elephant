"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { newSeed } from "@/client/draw-seed";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { LockIcon, RefreshIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { OkBanner, Stat, WarnBanner } from "@/ui/status";

/** What GET /api/games/[id]/draw answers. The server decides whether the draw is blocked. */
type DrawStatus = {
  version: number;
  players: number;
  gifts: number;
  blocked: "no-players" | "fewer-gifts-than-players" | "unnamed-players" | null;
  unnamed?: number;
  seed: string | null;
};
type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; status: DrawStatus };

const STALE = "The game changed since you opened this screen, so the draw did not run. Check the counts.";
const NOT_RUN = "The draw did not run. Try again.";
const OFFLINE = "We could not reach the server. Check your connection and try again.";

/** Every player needs a gift before the draw can start: says how many are missing, and what to do about it. */
function shortOfGifts({ players, gifts }: DrawStatus) {
  const missing = players - gifts;
  const one = missing === 1;
  const more = one ? "1 more gift" : `${missing} more gifts`;
  return {
    action: `Register ${more}`,
    why:
      `There ${one ? "is 1 fewer gift" : `are ${missing} fewer gifts`} than players, ` +
      `so ${one ? "1 player" : `${missing} players`} would end up with no gift. Register ${more} to start the draw.`,
  };
}

function whyBlocked({ blocked, players, gifts, unnamed }: DrawStatus): string {
  if (blocked === "unnamed-players") {
    const who = unnamed === 1 ? "1 player has" : `${unnamed} players have`;
    return `${who} no display name yet. Ask them to open their invite link.`;
  }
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
  /** True once the draw has been asked for here, so that if it has run, focus moves to the new heading. */
  const [tried, setTried] = useState(false);

  /** Fetches the latest state and shows it. Answers null, leaving the view to the caller, when that fails. */
  const refresh = useCallback(async (): Promise<DrawStatus | null> => {
    try {
      const response = await fetch(`/api/games/${gameId}/draw`, { cache: "no-store" });
      if (response.status === 401) setView({ kind: "signed-out" });
      if (response.status === 404) setView({ kind: "missing" });
      if (!response.ok) return null;
      const status: DrawStatus = await response.json();
      // Made here, not on the server's first render, and kept when the counts are fetched again.
      setSeed((current) => current || newSeed());
      setView({ kind: "ready", status });
      return status;
    } catch {
      return null;
    }
  }, [gameId]);

  const load = useCallback(async () => {
    // A refusal has already set its own view; anything else that fails on a first load is "failed".
    if (!(await refresh())) setView((view) => (view.kind === "loading" || view.kind === "failed" ? { kind: "failed" } : view));
  }, [refresh]);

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

  // Gifts turning out short takes away the control in use: put focus back at the top.
  const heading = useRef<HTMLHeadingElement>(null);
  const isShort = view.kind === "ready" && view.status.blocked === "fewer-gifts-than-players";
  const isUnnamed = view.kind === "ready" && view.status.blocked === "unnamed-players";
  useEffect(() => {
    if (tried && (isShort || isUnnamed)) heading.current?.focus();
  }, [isShort, isUnnamed, tried]);

  async function run(shown: DrawStatus) {
    if (running) return;
    setRunning(true);
    setTried(true);
    setError("");
    try {
      // Players joining does not change the game's version, so check the counts the host is agreeing to.
      const latest = await refresh();
      if (!latest) setError(OFFLINE);
      else if (latest.players !== shown.players || latest.gifts !== shown.gifts) setError(STALE);
      else if (latest.seed === null) {
        const response = await fetch(`/api/games/${gameId}/draw`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ seed, version: shown.version }),
        });
        if (!response.ok) {
          const body: { error?: string } = await response.json().catch(() => ({}));
          setError(body.error === "stale-version" ? STALE : NOT_RUN);
        }
        // Whatever happened, show what the server now says.
        await refresh();
      }
    } catch {
      setError(OFFLINE);
      // A lost reply may hide a draw that did run.
      await refresh();
    }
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
  const short = isShort ? shortOfGifts(status) : null;
  const blockedReason = whyBlocked(status);

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount />}>
      <div className="we-stack" style={{ gap: 10 }}>
        {drawn ? (
          <h1 key="drawn" ref={tried ? focusOnArrival : undefined} tabIndex={-1} className="we-display we-page-title">
            The draw has run
          </h1>
        ) : (
          <>
            <h1 ref={heading} tabIndex={-1} className="we-display we-page-title">
              Run the draw
            </h1>
            <p className="we-muted" style={{ margin: 0, maxWidth: 320 }}>
              The draw sets the turn order and gives every gift a draw position.
            </p>
          </>
        )}
      </div>

      <div className="we-stats">
        <Stat label="Players" value={status.players} />
        <Stat label="Gifts with photos" value={status.gifts} marked={isShort} />
      </div>

      {drawn ? (
        <OkBanner>The game is in progress.</OkBanner>
      ) : short ? (
        <WarnBanner title="The draw is blocked">{short.why}</WarnBanner>
      ) : isUnnamed ? (
        <WarnBanner title="The draw is blocked">{blockedReason}</WarnBanner>
      ) : status.blocked ? null : (
        <OkBanner>Every player can get a gift. You can run the draw.</OkBanner>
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
            {short ? (
              <LinkButton href={`/games/${gameId}/gifts`} variant="primary">
                {short.action}
              </LinkButton>
            ) : status.blocked === "no-players" || isUnnamed ? (
              <BlockedButton why={blockedReason}>Start draw</BlockedButton>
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
                    <Button ref={notYet} aria-disabled={running} onClick={() => !running && setAsking(false)}>
                      Not yet
                    </Button>
                    <Button variant="primary" aria-disabled={running} onClick={() => void run(status)}>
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
                Start draw
              </Button>
            )}
          </div>
        </>
      )}
    </PageShell>
  );
}
