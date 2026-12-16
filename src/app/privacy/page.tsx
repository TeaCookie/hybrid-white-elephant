import { LinkButton } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";

export const metadata = { title: "Privacy notice · Hybrid White Elephant" };

const listStyle = { margin: 0, paddingLeft: "1.25rem", lineHeight: 1.5 };

/** The plain-language privacy notice, in the design system's look. The words are the ones players already get by email. */
export default function Privacy() {
  return (
    <PageShell>
      <Present eyebrow="Privacy notice" title="How we handle your email" />
      <Card labelledBy="privacy-store-h">
        <div className="we-stack">
          <h2 id="privacy-store-h" className="we-title" style={{ fontSize: 22 }}>
            What we store
          </h2>
          <p style={{ margin: 0 }}>
            The person running your gift exchange (the host) gave us your email address so we can invite you and send reminders
            about your turn. That is all we use it for.
          </p>
          <ul style={listStyle}>
            <li>
              We store your address encrypted, with a separate scrambled copy used only to avoid inviting the same address twice.
            </li>
          </ul>
        </div>
      </Card>
      <Card labelledBy="privacy-see-h">
        <div className="we-stack">
          <h2 id="privacy-see-h" className="we-title" style={{ fontSize: 22 }}>
            Who can see your email
          </h2>
          <ul style={listStyle}>
            <li>Only the host can see your address. Helpers and other players see just your display name.</li>
            <li>We never write your address to our logs, and we never sell or share it.</li>
          </ul>
        </div>
      </Card>
      <Card labelledBy="privacy-email-h">
        <div className="we-stack">
          <h2 id="privacy-email-h" className="we-title" style={{ fontSize: 22 }}>
            Emails, signing in and your link
          </h2>
          <ul style={listStyle}>
            <li>
              Every email we send has two links: one to stop all emails for this game, and one to remove you from the game and
              delete your email straight away.
            </li>
            <li>
              You never need an account or password to play. Your invite link signs the first device in. To sign in on another
              device, we email you a six-digit code that expires in 10 minutes. Please do not forward your link to anyone.
            </li>
          </ul>
        </div>
      </Card>
      <LinkButton href="/">Back to the home page</LinkButton>
    </PageShell>
  );
}
