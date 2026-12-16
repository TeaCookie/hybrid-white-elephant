import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listGames, MAX_ACTIVE_GAMES } from "@/server/handlers";
import type { GameState } from "@/server/game-roster";
import { signedInHost } from "@/server/page-session";
import { productionDeps } from "@/server/production";
import { LinkButton } from "@/ui/buttons";
import { GameStateChip } from "@/ui/game-state";
import { HostAccount } from "@/ui/host-account";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";

export const metadata: Metadata = { title: "Your games · Hybrid White Elephant", robots: { index: false } };

/** The part of GET /api/games this page shows. A purged game is only a stub: a name, with no state or counts. */
type ListedGame = { id: string; name: string; active: boolean } & (
  | { purged?: false; state: GameState; players: number; gifts: number }
  | { purged: true }
);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Where a signed-in host lands: each game with where it has got to, and the way into it. */
export default async function GamesPage() {
  const host = await signedInHost();
  if (!host) redirect("/login");
  const { games }: { games: ListedGame[] } = await (await listGames(productionDeps(), host.id)).json();

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount email={host.email} />}>
      <h1 className="we-display we-page-title">Your games</h1>
      {games.length === 0 ? (
        <Card>
          <div className="we-stack" style={{ gap: 8 }}>
            <h2 className="we-gift-label">No games yet</h2>
            <p className="we-muted" style={{ margin: 0 }}>
              Games you create show up here, with where each one has got to.
            </p>
            <LinkButton href="/games/new" variant="primary">
              Create a game
            </LinkButton>
          </div>
        </Card>
      ) : (
        <>
          <LinkButton href="/games/new" variant="primary">
            Create a game
          </LinkButton>
          <ul role="list" className="we-list">
            {games.map((game) => (
              <li key={game.id}>
                {!game.purged ? (
                  <Link href={`/games/${game.id}`} className="we-card we-card-link">
                    <h2 className="we-gift-label">{game.name}</h2>
                    <span className="we-small we-muted">
                      {plural(game.players, "player")}, {plural(game.gifts, "gift")}
                    </span>
                    <GameStateChip state={game.state} />
                  </Link>
                ) : (
                  <div className="we-card we-card-link">
                    <h2 className="we-gift-label">{game.name}</h2>
                    <GameStateChip state="finished" />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="we-small we-muted" style={{ margin: 0 }}>
            {games.filter((g) => g.active).length} of {MAX_ACTIVE_GAMES} active games used.
          </p>
          {games.filter((g) => g.active).length >= MAX_ACTIVE_GAMES && (
            <p className="we-small we-muted" style={{ margin: 0 }}>
              You already have three active games, the most you can run at the same time. End an active game before starting
              another — a game that has finished no longer counts.
            </p>
          )}
        </>
      )}
      <Card>
        <div className="we-stack" style={{ gap: 8 }}>
          <h2 className="we-gift-label">Delete your account</h2>
          <p className="we-muted" style={{ margin: 0 }}>
            Deleting your account also deletes all your games and everything in them. This cannot be undone.
          </p>
          <LinkButton href="/account/delete">
            Delete your account
          </LinkButton>
        </div>
      </Card>
    </PageShell>
  );
}
