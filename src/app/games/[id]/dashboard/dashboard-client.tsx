"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import {
  GiftList,
  TurnList,
  nameTags,
  personName,
  type DashboardGift,
  type PersonRef,
  type TurnEntry,
} from "@/ui/player-cards";
import { Present } from "@/ui/present";
import { WarnBanner } from "@/ui/status";
import { ThemePicker } from "@/ui/theme-picker";

/** What GET /api/games/[id]/dashboard answers. A plain member who is not playing gets the limited shape only. */
type DashboardData = {
  id: string;
  name: string;
  drawn: boolean;
  ended: boolean;
  limited: boolean;
  viewer: { memberId: string; role: "host" | "helper" | "player" };
  joined: PersonRef[];
  participants: PersonRef[];
  helpers: string[];
  seed?: string | null;
  upNow?: PersonRef | null;
  pendingPick?: (PersonRef & { giftNumber: number }) | null;
  turnDeadline?: string | null;
  regularTurnsOver?: boolean;
  extraTurns?: PersonRef[];
  upNext?: PersonRef[];
  turnList?: TurnEntry[];
  gifts?: DashboardGift[];
  finalSwap?: { upNow: PersonRef | null; order: (PersonRef & { done: boolean })[] } | null;
  doubleMissed?: PersonRef;
};

type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; data: DashboardData };

const POLL_MS = 20_000;
const OFFLINE = "We could not reach the server. Check your connection — the board below is the last one we saw.";

function agoText(lastUpdated: number | null, now: number): string {
  if (lastUpdated === null) return "Not updated yet";
  const seconds = Math.max(0, Math.floor((now - lastUpdated) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

function deadlineText(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** A plain named list: position, name with (you)/(helper) tags, and a written note on the right. */
function PeopleList({
  people,
  viewerId,
  helperIds,
  noteFor,
}: {
  people: PersonRef[];
  viewerId: string;
  helperIds: ReadonlySet<string>;
  noteFor: (person: PersonRef) => string;
}) {
  return (
    <ol className="we-turns">
      {people.map((person, index) => (
        <li key={person.memberId} className="we-turn" aria-current={person.memberId === viewerId ? "true" : undefined}>
          <span className="we-turn-n">{index + 1}</span>
          <span className="we-turn-name">
            {personName(person)}
            <span className="we-small we-muted">{nameTags(person.memberId, viewerId, helperIds)}</span>
          </span>
          <span className="we-turn-note">{noteFor(person)}</span>
        </li>
      ))}
    </ol>
  );
}

export function DashboardClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [paused, setPaused] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [staleError, setStaleError] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const upKey = useRef<string | null>(null);

  const refresh = useCallback(async (initial: boolean): Promise<boolean> => {
    try {
      const response = await fetch(`/api/games/${gameId}/dashboard`, { cache: "no-store" });
      if (response.status === 401) {
        if (initial) setView({ kind: "signed-out" });
        return false;
      }
      if (response.status === 404) {
        if (initial) setView({ kind: "missing" });
        return false;
      }
      if (!response.ok) return false;
      const data: DashboardData = await response.json();
      const swapper = data.limited ? null : (data.finalSwap?.upNow ?? null);
      const up = swapper ?? (data.limited ? null : (data.upNow ?? null));
      const key = up ? `${swapper ? "swap" : "turn"}:${up.memberId}` : "none";
      if (upKey.current !== null && upKey.current !== key && up) {
        setAnnouncement(swapper ? `Final swap: ${personName(up)} is up now` : `${personName(up)} is up now`);
      }
      upKey.current = key;
      setLastUpdated(Date.now());
      setStaleError(false);
      setView({ kind: "ready", data });
      return true;
    } catch {
      return false;
    }
  }, [gameId]);
  const load = useCallback(async () => {
    if (!(await refresh(true))) {
      setView((view) => (view.kind === "loading" || view.kind === "failed" ? { kind: "failed" } : view));
    }
  }, [refresh]);

  useEffect(() => {
    void load();
  }, [load]);

  const ready = view.kind === "ready";
  useEffect(() => {
    if (!ready || paused) return;
    const timer = setInterval(() => {
      void refresh(false).then((ok) => {
        if (!ok) setStaleError(true);
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [ready, paused, refresh]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Whoever is up now may be below the fold of the fixed-height turn list: bring their row into view.
  useEffect(() => {
    if (!announcement) return;
    document.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [announcement]);

  const skipLink = (
    <a className="we-skip" href="#main">
      Skip to the game board
    </a>
  );
  const themeFooter = (
    <Card>
      <ThemePicker />
    </Card>
  );

  if (view.kind !== "ready") {
    return (
      <>
        {skipLink}
        <PageShell>
          {view.kind === "loading" && <p role="status">Loading…</p>}
          {view.kind === "signed-out" && (
            <>
              <p>Sign in to see this game. Players reopen their personal link; hosts log in.</p>
              <LinkButton href="/login" variant="primary">
                Log in as host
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
      </>
    );
  }

  const { data } = view;
  const helperIds = new Set(data.helpers);
  const viewerId = data.viewer.memberId;
  const gifts = data.gifts ?? [];
  const turnList = data.turnList ?? [];
  const swapper = data.finalSwap?.upNow ?? null;
  const upNow = swapper ?? data.upNow ?? null;
  const viewerIsTurnHolder = !data.limited && !swapper && data.upNow?.memberId === viewerId;
  const viewerIsSwapper = !data.limited && swapper?.memberId === viewerId;
  const listedIds = new Set(turnList.map((entry) => entry.memberId));
  const alsoWaiting = (data.upNext ?? []).filter((person) => !listedIds.has(person.memberId));
  const participantIds = new Set(data.participants.map((person) => person.memberId));

  const title = data.ended
    ? "The game has ended"
    : !data.drawn
      ? "Before the draw"
      : upNow
        ? `${personName(upNow)} is up now`
        : "Waiting for the next turn";
  const presentLine = data.limited
    ? "You are not playing yet. A gift needs to be registered for you before you can see the board."
    : data.pendingPick
      ? `${personName(data.pendingPick)} picked Gift ${data.pendingPick.giftNumber}. A helper or the host will open it and confirm it.`
      : data.ended
        ? "Here is who holds each gift at the end."
        : !data.drawn
          ? `${data.joined.length} joined · ${gifts.length} gifts registered`
          : swapper
            ? "Final swap: eligible players trade gifts in reverse draw order."
            : data.turnDeadline
              ? `Deadline ${deadlineText(data.turnDeadline)}`
              : undefined;
  const updatesCard = (
    <Card>
      <div className="we-stack" style={{ gap: 10 }}>
        <h2 className="we-title" style={{ fontSize: 22 }}>
          Updates
        </h2>
        <p className="we-small we-muted" style={{ margin: 0 }}>
          {paused ? `Updates paused — showing the board from ${agoText(lastUpdated, now)}.` : `Updated ${agoText(lastUpdated, now)}.`}
        </p>
        <div>
          <Button aria-pressed={paused} onClick={() => setPaused((value) => !value)}>
            {paused ? "Resume updates" : "Pause updates"}
          </Button>
        </div>
      </div>
    </Card>
  );

  return (
    <>
      {skipLink}
      <p className="we-sr" role="status" aria-live="polite">
        {announcement}
      </p>
      <PageShell
        role={
          <RoleChip view={data.viewer.role === "player"}>
            {data.viewer.role === "host" ? "Host" : data.viewer.role === "helper" ? "Helper" : "Player"}
          </RoleChip>
        }
        account={<HostAccount />}
        footer={themeFooter}
      >
        <Present eyebrow={data.name} title={title}>
          {presentLine}
        </Present>

        {staleError && (
          <p role="alert" style={{ margin: 0, fontWeight: 600 }}>
            {OFFLINE}
          </p>
        )}

        {data.doubleMissed && (
          <WarnBanner title="Missed two deadlines">
            {personName(data.doubleMissed)} has missed their turn and their pushed turn. As host, you can pick a gift for them
            or move their turn.
          </WarnBanner>
        )}

        {data.limited ? (
          <>
            <section aria-labelledby="playing-title" className="we-stack" style={{ gap: 12 }}>
              <h2 id="playing-title" className="we-title we-section-title">
                Who is playing
              </h2>
              {data.participants.length > 0 ? (
                <PeopleList people={data.participants} viewerId={viewerId} helperIds={helperIds} noteFor={() => "Playing"} />
              ) : (
                <p className="we-muted" style={{ margin: 0 }}>
                  Nobody is playing yet.
                </p>
              )}
            </section>
            <section aria-labelledby="joined-title" className="we-stack" style={{ gap: 12 }}>
              <h2 id="joined-title" className="we-title we-section-title">
                Who has joined
              </h2>
              <PeopleList
                people={data.joined}
                viewerId={viewerId}
                helperIds={helperIds}
                noteFor={(person) => (participantIds.has(person.memberId) ? "Playing" : "Not playing yet")}
              />
            </section>
          </>
        ) : !data.drawn ? (
          <section aria-labelledby="joined-title" className="we-stack" style={{ gap: 12 }}>
            <h2 id="joined-title" className="we-title we-section-title">
              Who has joined
            </h2>
            <PeopleList
              people={data.joined}
              viewerId={viewerId}
              helperIds={helperIds}
              noteFor={(person) => (participantIds.has(person.memberId) ? "Playing" : "Not playing yet")}
            />
            <p className="we-small we-muted" style={{ margin: 0 }}>
              The host runs the draw when every player has a gift registered.
            </p>
          </section>
        ) : (
          <>
            <section className="we-stack" style={{ gap: 12 }}>
              <h2 id="turn-order-title" className="we-title we-section-title">
                Turn order
              </h2>
              <TurnList turnList={turnList} viewerId={viewerId} regularTurnsOver={data.regularTurnsOver ?? false} />
            </section>

            {alsoWaiting.length > 0 && (
              <section aria-labelledby="also-waiting-title" className="we-stack" style={{ gap: 12 }}>
                <h2 id="also-waiting-title" className="we-title we-section-title">
                  Also waiting
                </h2>
                <PeopleList people={alsoWaiting} viewerId={viewerId} helperIds={helperIds} noteFor={() => "Waiting"} />
              </section>
            )}

            {(data.extraTurns?.length ?? 0) > 0 && (
              <Card>
                <div className="we-stack" style={{ gap: 10 }}>
                  <h2 className="we-title" style={{ fontSize: 22 }}>
                    Extra turns owed
                  </h2>
                  <PeopleList people={data.extraTurns ?? []} viewerId={viewerId} helperIds={helperIds} noteFor={() => "Extra turn"} />
                </div>
              </Card>
            )}
          </>
        )}

        {!data.limited && (
          <GiftList gifts={gifts} viewerIsTurnHolder={viewerIsTurnHolder} viewerIsSwapper={viewerIsSwapper} />
        )}

        {data.finalSwap && (
          <section aria-labelledby="final-swap-title" className="we-stack" style={{ gap: 12 }}>
            <h2 id="final-swap-title" className="we-title we-section-title">
              Final swap
            </h2>
            <ol className="we-turns">
              {data.finalSwap.order.map((person, index) => (
                <li
                  key={person.memberId}
                  className={`we-turn${data.finalSwap?.upNow?.memberId === person.memberId ? " we-turn-now" : ""}`}
                  aria-current={data.finalSwap?.upNow?.memberId === person.memberId ? "step" : undefined}
                >
                  <span className="we-turn-n">{index + 1}</span>
                  <span className="we-turn-name">
                    {personName(person)}
                    <span className="we-small we-muted">{nameTags(person.memberId, viewerId, helperIds)}</span>
                  </span>
                  <span className="we-turn-note">
                    {person.done ? "Done" : data.finalSwap?.upNow?.memberId === person.memberId ? "Up now" : "Waiting"}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {data.seed && (
          <Card>
            <div className="we-stack" style={{ gap: 10 }}>
              <h2 className="we-title" style={{ fontSize: 22 }}>
                Draw seed
              </h2>
              <p className="we-seed" style={{ margin: 0 }}>
                {data.seed}
              </p>
              <p className="we-small we-muted" style={{ margin: 0 }}>
                The same seed always gives the same order.
              </p>
            </div>
          </Card>
        )}

        {updatesCard}
      </PageShell>
    </>
  );
}
