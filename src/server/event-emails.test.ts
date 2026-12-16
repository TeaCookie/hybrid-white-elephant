import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { emailSends, members } from "@/db/schema";
import { encryptEmail } from "./member-crypto";
import { testEmailKeys } from "../../tests/support";
import { jsonRequest } from "../../tests/support";
import { createGameFixture } from "../../tests/game-fixture";
import { getEmailFlags, setEmailFlags } from "./email-flags";
import { DAILY_SEND_LIMIT, SIGN_IN_CODE_RESERVE } from "./email-policy";
import { endGame } from "./ending";
import { setGiftHolder } from "./host-edits";
import { requestSignInCode } from "./members";
import { hashToken } from "./passwords";
import { memberInvites } from "@/db/schema";
import { undoStep } from "./undo";

const START = new Date("2026-12-08T09:00:00Z");
const fixture = createGameFixture(START);
const { deps, email } = fixture;

beforeEach(() => fixture.reset());
afterAll(() => fixture.close());

const OPTIONAL = ["gift-stolen", "photo-needed", "undo-correction", "game-ended"] as const;

const setFlags = (flags: Record<string, boolean>) => setEmailFlags(deps, fixture.hostId, fixture.gameId, jsonRequest("/flags", "PUT", { flags }));
const enableAll = () => setFlags(Object.fromEntries(OPTIONAL.map((kind) => [kind, true])));
const mailsTo = (address: string, prefix: string) => email.sent.filter((m) => m.to === address && m.subject.startsWith(prefix));
const others = () =>
  email.sent.filter((m) => !m.subject.startsWith("It's your turn") && !m.subject.startsWith("Reminder"));

async function undo() {
  const body = JSON.stringify({ version: await fixture.version() });
  const request = new Request("http://localhost/x", { method: "POST", headers: { cookie: fixture.cy.cookie }, body });
  expect((await undoStep(deps, request, fixture.gameId)).status).toBe(200);
}

async function end() {
  const body = { version: await fixture.version() };
  expect((await endGame(deps, fixture.hostId, fixture.gameId, jsonRequest("/end", "POST", body))).status).toBe(200);
}

/** Everyone picks and is confirmed, so the regular turns are over. */
async function playToTheEnd() {
  for (const [index, seat] of fixture.order.entries()) {
    await fixture.pick(seat, index + 1);
    await fixture.confirm();
  }
}

/** The first player holds gift 1 and the second has stolen it. */
async function aSteal() {
  await fixture.startGame();
  const [first, second] = fixture.order;
  await fixture.pick(first!, 1);
  await fixture.confirm();
  await fixture.steal(second!, 1);
  return { first: first!, second: second! };
}

describe("the optional emails", () => {
  it("are off to begin with", async () => {
    const { flags } = await (await getEmailFlags(deps, fixture.hostId, fixture.gameId)).json();
    for (const kind of OPTIONAL) expect(flags[kind]).toBe(false);
  });

  it("send nothing while their flags are off", async () => {
    await aSteal();
    await undo();
    await fixture.pick(fixture.order[1]!, 2);
    await fixture.confirm();

    expect(others()).toEqual([]);
  });

  it("send nothing for what happened before the flag went on", async () => {
    await aSteal();
    await enableAll();
    await fixture.pick(fixture.order[0]!, 2);

    expect(others()).toEqual([]);
  });
});

describe("your gift was stolen", () => {
  it("goes to the player stolen from, naming the thief and the gift", async () => {
    await enableAll();
    const { first, second } = await aSteal();

    const mails = mailsTo(first.email, "Your gift was stolen");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain(second.name);
    expect(mails[0]!.text).toContain("Gift 1");
    expect(mails[0]!.text).toContain("remove me and delete my email now");
    expect(mailsTo(second.email, "Your gift was stolen")).toHaveLength(0);
  });
});

describe("photo needed", () => {
  it("goes to the helper and the host when a gift is confirmed without its photo", async () => {
    await enableAll();
    await fixture.startGame();
    await fixture.pick(fixture.order[0]!, 1);
    await fixture.confirm();

    const subject = "Photo needed";
    expect(mailsTo(fixture.cy.email, subject)).toHaveLength(1);
    expect(mailsTo("host@example.com", subject)).toHaveLength(1);
    expect(mailsTo(fixture.cy.email, subject)[0]!.text).toContain("Gift 1");
    expect(email.sent.filter((m) => m.subject.startsWith(subject))).toHaveLength(2);
  });

  it("also goes out when the host hands over a wrapped gift, leaving its photo to follow", async () => {
    await enableAll();
    await fixture.startGame();

    const body = { version: await fixture.version(), memberId: fixture.order[2]!.id };
    const response = await setGiftHolder(deps, fixture.hostId, fixture.gameId, "3", jsonRequest("/holder", "PUT", body));
    expect(response.status).toBe(200);

    expect(mailsTo(fixture.cy.email, "Photo needed")).toHaveLength(1);
    expect(mailsTo("host@example.com", "Photo needed")).toHaveLength(1);
  });

  it("is not sent again by later activity", async () => {
    await enableAll();
    await fixture.startGame();
    await fixture.pick(fixture.order[0]!, 1);
    await fixture.confirm();
    await fixture.pick(fixture.order[1]!, 2);

    expect(email.sent.filter((m) => m.subject.startsWith("Photo needed"))).toHaveLength(2);
  });
});

describe("undo correction", () => {
  it("goes to a player whose pending pick was undone, but not to the helper who undid it", async () => {
    await enableAll();
    await fixture.startGame();
    await fixture.pick(fixture.order[0]!, 1);

    await undo();

    expect(mailsTo(fixture.order[0]!.email, "Correction")).toHaveLength(1);
    expect(mailsTo(fixture.cy.email, "Correction")).toHaveLength(0);
  });

  it("goes to the players the undo affected", async () => {
    await enableAll();
    const { first, second } = await aSteal();

    await undo();

    expect(mailsTo(first.email, "Correction")).toHaveLength(1);
    expect(mailsTo(second.email, "Correction")).toHaveLength(1);
    expect(email.sent.filter((m) => m.subject.startsWith("Correction"))).toHaveLength(2);
    expect(mailsTo(first.email, "Correction")[0]!.text).toContain("undone");
  });
});

describe("game ended", () => {
  it("goes to every member who has an email", async () => {
    await enableAll();
    await fixture.startGame();
    await playToTheEnd();

    await end();

    const to = email.sent.filter((m) => m.subject.startsWith("The game has ended")).map((m) => m.to);
    // The host holds a member seat too.
    expect(to.sort()).toEqual([...fixture.players.map((p) => p.email), fixture.cy.email, "host@example.com"].sort());
  });
});

describe("an invitation with no name", () => {
  it("hears nothing about the game, not even that it ended: it is not in the game", async () => {
    await enableAll();
    await deps.db.insert(members).values({ gameId: fixture.gameId, emailCiphertext: encryptEmail(testEmailKeys, "pending@example.com") });
    await deps.db.insert(members).values({ gameId: fixture.gameId, claimedAt: deps.now(), emailCiphertext: encryptEmail(testEmailKeys, "opened@example.com") });
    await fixture.startGame();
    await playToTheEnd();

    await end();

    const everyone = email.sent.map((m) => m.to);
    expect(everyone).not.toContain("pending@example.com");
    expect(everyone).not.toContain("opened@example.com");
    expect(email.sent.some((m) => m.subject.startsWith("The game has ended"))).toBe(true);
  });
});

describe("the send budget", () => {
  it("never lets a flipped-on flag block a sign-in code", async () => {
    await enableAll();
    await deps.db
      .insert(emailSends)
      .values(Array.from({ length: DAILY_SEND_LIMIT + 5 }, () => ({ gameId: fixture.gameId, kind: "gift-stolen" as const, sentAt: deps.now() })));
    const token = "claimed-link";
    await deps.db.insert(memberInvites).values({ memberId: fixture.ada.id, tokenHash: hashToken(token), expiresAt: new Date("2027-01-01"), usedAt: deps.now() });

    await requestSignInCode(deps, jsonRequest("/code", "POST", { token }));

    expect(email.sent.map((m) => m.subject)).toEqual(["Your sign-in code"]);
  });

  it("keeps optional emails from using the room left for turn emails", async () => {
    await enableAll();
    await deps.db
      .insert(emailSends)
      .values(Array.from({ length: DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE - 1 }, () => ({ gameId: fixture.gameId, kind: "gift-stolen" as const, sentAt: deps.now() })));

    await aSteal();
    await undo();

    // Everything optional is held back, yet the turn emails still went.
    expect(others()).toEqual([]);
    expect(email.sent.filter((m) => m.subject.startsWith("It's your turn")).length).toBeGreaterThan(0);
  });

  it("holds optional emails back before it holds a turn email", async () => {
    await enableAll();
    await deps.db
      .insert(emailSends)
      .values(Array.from({ length: DAILY_SEND_LIMIT - 40 }, () => ({ gameId: fixture.gameId, kind: "invite" as const, sentAt: deps.now() })));

    await aSteal();

    expect(mailsTo(fixture.order[0]!.email, "Your gift was stolen")).toHaveLength(0);
    expect(email.sent.some((m) => m.subject.startsWith("It's your turn"))).toBe(true);
  });

  it("does not fail the action when an email cannot be sent", async () => {
    await enableAll();
    await fixture.startGame();
    await fixture.pick(fixture.order[0]!, 1);
    email.send = async () => {
      throw new Error("provider down");
    };

    await fixture.confirm();
  });
});
