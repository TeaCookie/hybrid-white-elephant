import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listGames, MAX_ACTIVE_GAMES } from "@/server/handlers";
import { signedInHost } from "@/server/page-session";
import { productionDeps } from "@/server/production";
import { HostAccount } from "@/ui/host-account";
import { PageShell, RoleChip } from "@/ui/page-shell";
import { CreateGameFlow } from "./create-game-flow";

export const metadata: Metadata = { title: "Create a game · Hybrid White Elephant", robots: { index: false } };

/** A host names a new game here. Signed-out visitors go to log in first, as on the games list. */
export default async function CreateGamePage() {
  const host = await signedInHost();
  if (!host) redirect("/login");
  const { games }: { games: { active: boolean }[] } = await (await listGames(productionDeps(), host.id)).json();
  const activeCount = games.filter((g) => g.active).length;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount email={host.email} />}>
      <Link href="/games" className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to your games
      </Link>
      <div className="we-stack" style={{ gap: 8 }}>
        <h1 className="we-display we-page-title">Create a game</h1>
        <p className="we-muted" style={{ margin: 0 }}>
          Give the game a name people will recognise, such as the team or office taking part. You can change who is in it
          afterwards.
        </p>
      </div>
      <CreateGameFlow activeCount={activeCount} maxActiveGames={MAX_ACTIVE_GAMES} />
    </PageShell>
  );
}
