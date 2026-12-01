import type { Metadata } from "next";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { ThemePicker } from "@/ui/theme-picker";

export const metadata: Metadata = {
  title: "Design system · Hybrid White Elephant",
  robots: { index: false },
};

/** The shared building blocks on one page, for reviewing a theme change and for browser tests of the blocks themselves. */
export default function DesignSystemPage() {
  return (
    <PageShell
      role={<RoleChip>Host</RoleChip>}
      footer={
        <Card>
          <ThemePicker />
        </Card>
      }
    >
      <h1 className="we-display" style={{ fontSize: 40, color: "var(--b900)" }}>
        Gift wrap
      </h1>

      <Card>
        <div className="we-stack">
          <h2 className="we-title" style={{ fontSize: 22 }}>
            Role chips
          </h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <RoleChip>Host</RoleChip>
            <RoleChip>Helper</RoleChip>
            <RoleChip>Player</RoleChip>
            <RoleChip view>View only</RoleChip>
          </div>
        </div>
      </Card>

      <Card>
        <div className="we-stack">
          <h2 className="we-title" style={{ fontSize: 22 }}>
            Buttons
          </h2>
          <Button>Pick a new seed</Button>
          <Button variant="primary">Run the draw</Button>
          <LinkButton href="/">Back to the home page</LinkButton>
          <BlockedButton why="There are 2 fewer gifts than players.">Run the draw anyway</BlockedButton>
        </div>
      </Card>
    </PageShell>
  );
}
