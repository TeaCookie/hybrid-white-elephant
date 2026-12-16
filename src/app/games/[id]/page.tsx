import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { hostGameHome, type HomeGift, type HostGameHome } from "@/server/host-games";
import { signedInHost } from "@/server/page-session";
import { productionDeps } from "@/server/production";
import { LinkButton } from "@/ui/buttons";
import { GameStateChip } from "@/ui/game-state";
import { HostAccount } from "@/ui/host-account";
import { PageShell, RoleChip } from "@/ui/page-shell";
import { RotateLink } from "./rotate-link";

export const metadata: Metadata = { title: "Game · Hybrid White Elephant", robots: { index: false }, referrer: "no-referrer" };

function status(gift: HomeGift) {
  if (!gift.opened) return "Wrapped";
  const holder = gift.holder ? `held by ${gift.holder.displayName ?? "someone who has left"}` : "held by nobody";
  return `Opened, ${holder}${gift.locked ? ", locked" : ""}`;
}

function Gift({ gift }: { gift: HomeGift }) {
  return (
    <li className="we-gift-row">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="we-thumb" src={gift.photoUrl} alt={gift.altText || `Photo of ${gift.label}`} />
      <div style={{ minWidth: 0 }}>
        <p className="we-gift-label" style={{ fontSize: 15 }}>
          {gift.label}
        </p>
        <span className="we-small we-muted">{status(gift)}</span>
        {gift.altText && <p className="we-gift-alt">{gift.altText}</p>}
      </div>
    </li>
  );
}

/** One card per person, or per group of gifts, under a heading of its own. */
function MemberCard({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li className="we-card we-stack" style={{ gap: 10 }}>
      <h3 className="we-gift-label">{name}</h3>
      {children}
    </li>
  );
}

const Gifts = ({ gifts }: { gifts: HomeGift[] }) => (
  <ul role="list" className="we-list">
    {gifts.map((gift) => (
      <Gift key={gift.number} gift={gift} />
    ))}
  </ul>
);

/** Everyone listed here is in the game and so has a name; an invitation without one is never shown as a person. */
function nameOf(member: { displayName: string; you: boolean; helper: boolean }) {
  const tags = [member.you ? "you" : null, member.helper ? "helper" : null].filter(Boolean);
  return tags.length > 0 ? `${member.displayName} (${tags.join(", ")})` : member.displayName;
}

export default async function GameHomePage({ params }: { params: Promise<{ id: string }> }) {
  const host = await signedInHost();
  if (!host) redirect("/login");
  const { id } = await params;
  const response = await hostGameHome(productionDeps(), host.id, id);
  if (!response.ok) notFound();
  const game: HostGameHome = await response.json();

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount email={host.email} />}>
      <Link href="/games" className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to your games
      </Link>
      <div className="we-stack" style={{ gap: 10 }}>
        <h1 className="we-display we-page-title" style={{ overflowWrap: "anywhere" }}>
          {game.name}
        </h1>
        <GameStateChip state={game.state} />
      </div>

      <h2 className="we-title we-section-title">Players ({game.players.length})</h2>
      {game.players.length > 0 && (
        <ul role="list" className="we-list">
          {game.players.map((player) => (
            <MemberCard key={player.memberId} name={nameOf(player)}>
              {player.gifts.length > 0 ? (
                <Gifts gifts={player.gifts} />
              ) : (
                <p className="we-muted" style={{ margin: 0 }}>
                  Playing, with no gift of theirs in the game now.
                </p>
              )}
              {game.state !== "finished" && !player.you && (
                <RotateLink gameId={id} memberId={player.memberId} displayName={player.displayName} />
              )}
            </MemberCard>
          ))}
        </ul>
      )}

      {game.withoutGift.length > 0 && (
        <>
          <h2 className="we-title we-section-title">No gift registered yet ({game.withoutGift.length})</h2>
          <ul role="list" className="we-list">
            {game.withoutGift.map((member) => (
              <MemberCard key={member.memberId} name={nameOf(member)}>
                <p className="we-muted" style={{ margin: 0 }}>
                  {member.helper ? "Helping. Plays once a gift is registered for them." : "Not playing until a gift is registered."}
                </p>
                {game.state !== "finished" && !member.you && (
                  <RotateLink gameId={id} memberId={member.memberId} displayName={member.displayName} />
                )}
              </MemberCard>
            ))}
          </ul>
        </>
      )}

      {game.otherGifts.length > 0 && (
        <>
          <h2 className="we-title we-section-title">Gifts from people no longer playing ({game.otherGifts.length})</h2>
          <div className="we-card">
            <Gifts gifts={game.otherGifts} />
          </div>
        </>
      )}

      <LinkButton href={`/games/${id}/rules/history`}>Rule history</LinkButton>

      <div className="we-foot-action we-stack">
        <LinkButton href={`/games/${id}/members`}>Members</LinkButton>
        {game.state !== "finished" && (
          <>
            <LinkButton href={`/games/${id}/invite`}>Invite players</LinkButton>
            <LinkButton href={`/games/${id}/gifts`}>Register gifts</LinkButton>
            <LinkButton href={`/games/${id}/draw`} variant="primary">
              {game.state === "before-draw" ? "Go to the draw" : "See the draw"}
            </LinkButton>
            <LinkButton href={`/games/${id}/rules`}>Game rules</LinkButton>
          </>
        )}
      </div>
    </PageShell>
  );
}
