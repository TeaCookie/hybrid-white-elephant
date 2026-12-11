import { redirect } from "next/navigation";
import { signedInHost } from "@/server/page-session";
import { LinkButton } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { ThemePicker } from "@/ui/theme-picker";

/** Signed-out visitors see what the app is. A signed-in host goes straight to their games. */
export default async function Home() {
  if (await signedInHost()) redirect("/games");
  return (
    <PageShell
      footer={
        <Card>
          <ThemePicker />
        </Card>
      }
    >
      <section className="we-hero we-paper">
        <h1 className="we-display" style={{ fontSize: 40 }}>
          Hybrid White Elephant
        </h1>
        <p style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>
          A white elephant gift exchange for teams who are never all in the office on the same day.
        </p>
      </section>

      <Card>
        <div className="we-stack">
          <h2 className="we-title" style={{ fontSize: 22 }}>
            How it works
          </h2>
          <p style={{ margin: 0 }}>
            The gifts stay wrapped in one office. The game plays out over several days, and each player acts when it is their
            turn: pick a wrapped gift to open, or steal one that is already open.
          </p>
          <p style={{ margin: 0 }}>
            The app keeps track of who holds what, whose turn it is and which gifts are locked, so nobody has to be in the
            room at the same time.
          </p>
        </div>
      </Card>

      <Card>
        <div className="we-stack">
          <h2 className="we-title" style={{ fontSize: 22 }}>
            Running a game?
          </h2>
          <p style={{ margin: 0 }}>
            Hosts create the game, set the rules, invite players and appoint helpers to handle the physical gifts.
          </p>
          <LinkButton href="/signup" variant="primary">
            Sign up as a host
          </LinkButton>
          <LinkButton href="/login">Log in</LinkButton>
        </div>
      </Card>

      <Card>
        <div className="we-stack">
          <h2 className="we-title" style={{ fontSize: 22 }}>
            Playing?
          </h2>
          <p style={{ margin: 0 }}>
            You do not need an account. Use the personal link your host emailed you to join your game.
          </p>
        </div>
      </Card>
    </PageShell>
  );
}
