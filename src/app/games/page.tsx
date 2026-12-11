import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { listGames } from "@/server/handlers";
import { signedInHost } from "@/server/page-session";
import { productionDeps } from "@/server/production";
import { HostAccount } from "@/ui/host-account";
import { PageShell, RoleChip } from "@/ui/page-shell";

export const metadata: Metadata = { title: "Your games · Hybrid White Elephant", robots: { index: false } };

/** The part of GET /api/games this page shows. */
type ListedGame = { id: string; name: string };

/**
 * Where a signed-in host lands. For now it lists each game by name; the full games list (state, opening a game, the
 * empty state's next step) is its own screen, issue #36.
 */
export default async function GamesPage() {
  const host = await signedInHost();
  if (!host) redirect("/login");
  const { games }: { games: ListedGame[] } = await (await listGames(productionDeps(), host.id)).json();

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount email={host.email} />}>
      <h1 className="we-display we-page-title">Your games</h1>
      {games.length === 0 ? (
        <p style={{ margin: 0 }}>You have no games yet.</p>
      ) : (
        <ul className="we-stack" style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {games.map((game) => (
            <li key={game.id} className="we-card">
              <h2 className="we-gift-label">{game.name}</h2>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
