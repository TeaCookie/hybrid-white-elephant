import type { Metadata } from "next";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { GiftList, TurnList, type DashboardGift, type TurnEntry } from "@/ui/player-cards";
import { ThemePicker } from "@/ui/theme-picker";

export const metadata: Metadata = {
  title: "Design system · Hybrid White Elephant",
  robots: { index: false },
};

/**
 * Static fixtures for the player-and-gift cards below: the same components the dashboard renders from the API,
 * with made-up people and gifts, so the pattern can be reviewed without a game in the database.
 */
const EXAMPLE_PLAYERS: TurnEntry[] = [
  { position: 1, memberId: "maya", displayName: "Maya Chen", upNow: false },
  { position: 2, memberId: "dev", displayName: "Dev Patel", upNow: false },
  { position: 3, memberId: "jonas", displayName: "Jonas Park", upNow: true },
  { position: 4, memberId: "priya", displayName: "Priya Nair", upNow: false },
  { position: 5, memberId: "sam", displayName: "Sam Ortiz", upNow: false },
  { position: 6, memberId: "alex", displayName: "Alex Rivera", upNow: false },
  { position: 7, memberId: "taylor", displayName: "Taylor Brooks", upNow: false },
  { position: 8, memberId: "jordan", displayName: "Jordan Lee", upNow: false },
];

/** A flat-colour square stands in for a gift photo in the fixtures. */
function examplePhoto(hex: string) {
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96'%3E%3Crect width='96' height='96' fill='${hex}'/%3E%3C/svg%3E`;
}

function exampleGift(number: number, over: Partial<DashboardGift> = {}): DashboardGift {
  return {
    number,
    label: `Gift ${number}`,
    altText: "",
    photoUrl: "",
    opened: false,
    pending: false,
    holder: null,
    photoToFollow: false,
    openedPhotoUrl: null,
    freePick: false,
    stealCount: 0,
    locked: false,
    steal: null,
    swap: null,
    ...over,
  };
}

const EXAMPLE_GIFTS: DashboardGift[] = [
  exampleGift(3, {
    opened: true,
    locked: true,
    stealCount: 2,
    holder: { memberId: "maya", displayName: "Maya Chen" },
    altText: "A mustard-yellow scarf, folded in a square.",
    openedPhotoUrl: examplePhoto("%23B5414D"),
  }),
  exampleGift(11, {
    opened: true,
    holder: { memberId: "maya", displayName: "Maya Chen" },
    altText: "A paperback with a green cover.",
    openedPhotoUrl: examplePhoto("%233F6B55"),
  }),
  exampleGift(12, {
    opened: true,
    photoToFollow: true,
    holder: { memberId: "maya", displayName: "Maya Chen" },
    altText: "A tin of shortbread rounds.",
  }),
  exampleGift(4, {
    opened: true,
    holder: { memberId: "dev", displayName: "Dev Patel" },
    altText: "A blue water bottle.",
    openedPhotoUrl: examplePhoto("%23264F7D"),
  }),
  exampleGift(7, {
    opened: true,
    photoToFollow: true,
    holder: { memberId: "priya", displayName: "Priya Nair" },
    altText: "A ceramic mug with a fox on it.",
  }),
  exampleGift(15, {
    opened: true,
    stealCount: 1,
    holder: { memberId: "priya", displayName: "Priya Nair" },
    altText: "Striped wool socks, rolled into a ball.",
    openedPhotoUrl: examplePhoto("%237A4326"),
  }),
  exampleGift(8, {
    opened: true,
    holder: { memberId: "sam", displayName: "Sam Ortiz" },
    altText: "A desk plant in a terracotta pot.",
    openedPhotoUrl: examplePhoto("%234F6B4A"),
  }),
  exampleGift(16, {
    opened: true,
    holder: { memberId: "sam", displayName: "Sam Ortiz" },
    altText: "A packet of spiced hot chocolate.",
    openedPhotoUrl: examplePhoto("%238C5230"),
  }),
  exampleGift(17, {
    opened: true,
    photoToFollow: true,
    holder: { memberId: "sam", displayName: "Sam Ortiz" },
    altText: "A wooden bookmark shaped like a leaf.",
  }),
  exampleGift(18, {
    opened: true,
    holder: { memberId: "alex", displayName: "Alex Rivera" },
    altText: "A hand-poured candle in an amber jar.",
    openedPhotoUrl: examplePhoto("%23A22B3A"),
  }),
  exampleGift(19, {
    opened: true,
    holder: { memberId: "taylor", displayName: "Taylor Brooks" },
    altText: "A jigsaw puzzle of a mountain lake.",
    openedPhotoUrl: examplePhoto("%2333669E"),
  }),
  exampleGift(20, {
    opened: true,
    locked: true,
    stealCount: 3,
    holder: { memberId: "taylor", displayName: "Taylor Brooks" },
    altText: "A brass bottle opener with a corkscrew.",
    openedPhotoUrl: examplePhoto("%235E1620"),
  }),
  exampleGift(5, { pending: true, altText: "A long, narrow box." }),
  exampleGift(9, { altText: "A small box tied with string." }),
  exampleGift(21, { altText: "Something soft in a cloth bag." }),
  exampleGift(22, {
    opened: true,
    freePick: true,
    altText: "A puzzle cube, already scrambled once.",
    openedPhotoUrl: examplePhoto("%233F6B55"),
  }),
];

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

      <div className="we-stack">
        <h2 className="we-title" style={{ fontSize: 22 }}>
          Turn list
        </h2>
        <p className="we-small we-muted" style={{ margin: 0 }}>
          Static example, as the signed-in player Jonas would see it: the turn order first — number, name and status only, in a
          box that keeps its height and scrolls — then every gift with who holds it. Status is written out, never shown by
          colour alone.
        </p>
      </div>
      <TurnList turnList={EXAMPLE_PLAYERS} viewerId="jonas" />
      <GiftList gifts={EXAMPLE_GIFTS} viewerIsTurnHolder />
    </PageShell>
  );
}
