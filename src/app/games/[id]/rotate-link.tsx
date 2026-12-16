"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/ui/buttons";
import { Card } from "@/ui/page-shell";
import { SentBanner, WarnBanner } from "@/ui/status";

/**
 * The host replacing one person's personal link. Asking first puts focus on the safe answer ("Not yet"); confirming
 * tells the host plainly that the old link stops working at once and a new one is emailed, and the answer afterwards
 * says whether that email could go. The new link itself is never shown to the host.
 */
export function RotateLink({ gameId, memberId, displayName }: { gameId: string; memberId: string; displayName: string }) {
  const [asking, setAsking] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [done, setDone] = useState<{ emailed: boolean } | null>(null);
  const [error, setError] = useState("");
  const titleId = useId();

  const opener = useRef<HTMLButtonElement>(null);
  const notYet = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  const finished = useRef<HTMLDivElement>(null);

  // Opening the question puts focus on the safe answer; cancelling returns focus to the button that opened it.
  useEffect(() => {
    if (asking) notYet.current?.focus();
    else if (wasAsking.current && !done) opener.current?.focus();
    wasAsking.current = asking;
  }, [asking, done]);

  // The button that opened the question is gone once the rotation is done: put focus on the result instead.
  useEffect(() => {
    if (done) finished.current?.focus();
  }, [done]);

  async function rotate() {
    if (rotating) return;
    setRotating(true);
    setError("");
    try {
      const response = await fetch(`/api/games/${gameId}/members/${memberId}/rotate-link`, { method: "POST" });
      if (response.ok) {
        const body: { emailed?: unknown } = await response.json().catch(() => ({}));
        setDone({ emailed: body.emailed === true });
        setAsking(false);
      } else {
        setError(
          response.status === 404
            ? `We could not rotate ${displayName}'s link. They may have left the game, or the game may have ended.`
            : `We could not rotate ${displayName}'s link. Try again.`,
        );
      }
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    }
    setRotating(false);
  }

  if (done) {
    return (
      <div ref={finished} tabIndex={-1}>
        {done.emailed ? (
          <SentBanner>
            {displayName}&apos;s old link no longer works. A new link has been emailed to them.
          </SentBanner>
        ) : (
          <WarnBanner title="Link rotated, but not emailed">
            {displayName}&apos;s old link no longer works. No new link could be emailed — invite their address again later
            to send one.
          </WarnBanner>
        )}
      </div>
    );
  }

  if (asking) {
    return (
      <Card className="we-confirm" labelledBy={titleId}>
        <div className="we-stack">
          <h3 id={titleId} className="we-title" style={{ fontSize: 20, color: "var(--b900)", margin: 0 }}>
            Rotate {displayName}&apos;s link?
          </h3>
          <p className="we-muted" style={{ margin: 0, fontSize: 14 }}>
            Their old link will stop working at once, and any device signed in with it will be signed out. We will email
            them a new link to take their seat again.
          </p>
          {error && (
            <p role="alert" style={{ margin: 0, fontWeight: 600 }}>
              {error}
            </p>
          )}
          <div className="we-confirm-actions">
            <Button
              ref={notYet}
              aria-disabled={rotating}
              onClick={() => {
                if (!rotating) setAsking(false);
              }}
            >
              Not yet
            </Button>
            <Button variant="primary" aria-disabled={rotating} onClick={() => void rotate()}>
              {rotating ? "Rotating…" : "Yes, rotate it"}
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div style={{ alignSelf: "flex-start" }}>
      <Button
        ref={opener}
        onClick={() => {
          setError("");
          setAsking(true);
        }}
      >
        Rotate link for {displayName}
      </Button>
    </div>
  );
}
