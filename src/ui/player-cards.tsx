import type { CSSProperties, ReactNode } from "react";
import { GiftCarousel } from "./gift-carousel";
import { CheckIcon, GiftIcon, LockIcon } from "./icons";

/** A person as the dashboard names them. The name is null once they have left and it has been deleted. */
export type PersonRef = { memberId: string; displayName: string | null };

/** One entry of the turn list: a player's permanent place in the draw order, and whether they are up now. */
export type TurnEntry = PersonRef & { position: number; upNow: boolean };

/**
 * A gift as the dashboard shows it: label, alt text, photo links and state, never who brought it.
 * `steal` and `swap` say whether whoever is up may take it, with the reason in plain language when not.
 */
export type DashboardGift = {
  number: number;
  label: string;
  altText: string;
  photoUrl: string;
  opened: boolean;
  pending: boolean;
  holder: PersonRef | null;
  photoToFollow: boolean;
  openedPhotoUrl: string | null;
  freePick: boolean;
  stealCount: number;
  locked: boolean;
  steal: { allowed: boolean; message?: string } | null;
  swap: { allowed: boolean; message?: string } | null;
};

export function personName(person: PersonRef): string {
  return person.displayName ?? "someone who has left";
}

/** "(you)", "(helper)" and the like, beside a name. Empty when there is nothing to tag. */
export function nameTags(memberId: string, viewerId: string | null, helperIds: ReadonlySet<string>): string {
  const tags = [viewerId === memberId ? "you" : null, helperIds.has(memberId) ? "helper" : null].filter(Boolean);
  return tags.length > 0 ? ` (${tags.join(", ")})` : "";
}

/**
 * The gift's state as one chip, word and icon together: never colour alone, and never a stack of chips
 * restating each other. A locked gift is opened by definition, so it reads as one state. A pending pick is
 * a wrapped gift somebody chose and a helper or host is about to open — not a steal waiting to happen.
 */
export function GiftChips({ gift }: { gift: DashboardGift }) {
  if (gift.pending) return <span className="we-chip we-chip-now">Waiting to be opened</span>;
  if (gift.locked)
    return (
      <span className="we-chip we-chip-locked">
        <LockIcon /> Opened and locked
      </span>
    );
  if (gift.opened)
    return (
      <span className="we-chip we-chip-opened">
        <CheckIcon /> Opened
      </span>
    );
  return (
    <span className="we-chip we-chip-unopened">
      <GiftIcon /> Unopened
    </span>
  );
}

/**
 * The square gift photo. An opened gift shows the photo taken when it was opened; while that photo is still to
 * follow, or for a gift with no photo to show, the striped placeholder says so in words. The gift's number sits
 * on the corner either way.
 */
export function GiftPhoto({ gift, style }: { gift: DashboardGift; style?: CSSProperties }) {
  const src = gift.opened ? gift.openedPhotoUrl : gift.photoUrl || null;
  return (
    <div className="we-photo" style={{ overflow: "hidden", flex: "none", ...style }}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={gift.altText || `Photo of ${gift.label}`}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <span style={{ position: "absolute", left: 4, right: 4, bottom: 8, textAlign: "center" }}>
          {gift.opened ? "Photo to follow" : "Wrapped"}
        </span>
      )}
      <span className="we-pos">{gift.number}</span>
    </div>
  );
}

/**
 * One gift as a tall card in the gifts carousel: the square photo across the top, then label, its one state
 * chip, who holds it, and — only for the viewer whose turn it is — whether they may steal or swap for it,
 * or why not.
 */
export function GiftRow({
  gift,
  holderLine,
  canStealInfo = false,
  canSwapInfo = false,
}: {
  gift: DashboardGift;
  /** "Held by …" for an opened gift; a wrapped gift has no holder to name. */
  holderLine?: ReactNode;
  canStealInfo?: boolean;
  canSwapInfo?: boolean;
}) {
  return (
    <div className="we-gift we-gift-tall">
      <GiftPhoto gift={gift} style={{ width: "100%", height: "auto", aspectRatio: "1 / 1" }} />
      <div className="we-stack" style={{ gap: 6, minWidth: 0 }}>
        <h3 className="we-gift-label">{gift.label}</h3>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <GiftChips gift={gift} />
        </div>
        {holderLine ? (
          <p className="we-holder" style={{ margin: 0 }}>
            {holderLine}
          </p>
        ) : null}
        {gift.altText && <p className="we-gift-alt">{gift.altText}</p>}
        {gift.stealCount > 0 && (
          <p className="we-gift-alt" style={{ margin: 0 }}>
            Stolen {gift.stealCount} {gift.stealCount === 1 ? "time" : "times"}
          </p>
        )}
        {canStealInfo && gift.steal && (
          <p className="we-gift-alt" style={{ margin: 0, fontWeight: 600 }}>
            {gift.steal.allowed ? "You can steal this gift." : gift.steal.message}
          </p>
        )}
        {canSwapInfo && gift.swap && (
          <p className="we-gift-alt" style={{ margin: 0, fontWeight: 600 }}>
            {gift.swap.allowed ? "You can swap for this gift." : gift.swap.message}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The turn list, and nothing else: draw position, name, and whether the turn is done, up now or waiting.
 * It keeps a constant height (five turns visible) and scrolls within itself, so the gifts below it never
 * jump when the order changes. A long name ellipsises on one line rather than wrapping onto a second.
 * Done is everyone before whoever is up now.
 */
export function TurnList({
  turnList,
  viewerId = null,
  regularTurnsOver = false,
}: {
  turnList: TurnEntry[];
  /** The viewer's own seat, tagged "(You)" in their row so they can find themselves at a glance. */
  viewerId?: string | null;
  regularTurnsOver?: boolean;
}) {
  if (turnList.length === 0) {
    return (
      <p className="we-muted" style={{ margin: 0 }}>
        The turn order is set when the draw runs.
      </p>
    );
  }
  const upIndex = turnList.findIndex((entry) => entry.upNow);
  return (
    <div role="region" aria-label="Turn order" tabIndex={0} className="we-turn-scroll">
      <ol className="we-turns" style={{ boxShadow: "none" }}>
        {turnList.map((entry, index) => {
          const note = entry.upNow
            ? "Up now"
            : upIndex === -1
              ? regularTurnsOver
                ? "Done"
                : "Waiting"
              : index < upIndex
                ? "Done"
                : "Waiting";
          return (
            <li
              key={entry.memberId}
              className={`we-turn${entry.upNow ? " we-turn-now" : note === "Waiting" ? " we-turn-wait" : " we-turn-done"}`}
              aria-current={entry.upNow ? "step" : undefined}
            >
              <span className="we-turn-n">{entry.position}</span>
              <span
                className="we-turn-name"
                title={personName(entry)}
                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {personName(entry)}
                {viewerId === entry.memberId && <span className="we-small we-muted"> (You)</span>}
              </span>
              <span className="we-turn-note">{note}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Every gift in the game, in gift-number order, as tall cards in a sideways carousel that breaks out to the
 * device edges below the turn list. An opened gift names who holds it (or that nobody does); a wrapped gift
 * has no holder yet. Who brought any of them never shows.
 */
export function GiftList({
  gifts,
  viewerIsTurnHolder = false,
  viewerIsSwapper = false,
}: {
  gifts: DashboardGift[];
  viewerIsTurnHolder?: boolean;
  viewerIsSwapper?: boolean;
}) {
  if (gifts.length === 0) return null;
  const sorted = [...gifts].sort((a, b) => a.number - b.number);
  const holderLine = (gift: DashboardGift) =>
    !gift.opened
      ? undefined
      : gift.holder
        ? `Held by ${personName(gift.holder)}`
        : "Held by nobody — whoever is up can take it.";
  return (
    <section className="we-stack" style={{ gap: 12 }}>
      <h2 id="gifts-title" className="we-title we-section-title">
        Gifts
      </h2>
      <GiftCarousel>
        {sorted.map((gift) => (
          <GiftRow
            key={gift.number}
            gift={gift}
            holderLine={holderLine(gift)}
            canStealInfo={viewerIsTurnHolder}
            canSwapInfo={viewerIsSwapper}
          />
        ))}
      </GiftCarousel>
    </section>
  );
}
