import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { emailSends, memberInvites, members, type EmailKind } from "@/db/schema";
import { jsonRequest } from "../../tests/support";
import { createGameFixture } from "../../tests/game-fixture";
import { runDailyJob } from "./daily";
import { getEmailFlags, setEmailFlags } from "./email-flags";
import { DAILY_SEND_LIMIT, SIGN_IN_CODE_RESERVE, YOUR_TURN_RESERVE } from "./email-policy";
import { inviteMembers, requestSignInCode } from "./members";
import { sendToMember } from "./member-mail";
import { hashToken } from "./passwords";

// Tuesday 9:00 UTC: the first reminder is Wednesday 08:00 and the first deadline Wednesday 17:00.
const START = new Date("2026-12-08T09:00:00Z");
const fixture = createGameFixture(START);
const { deps, email } = fixture;

beforeEach(() => fixture.reset());
afterAll(() => fixture.close());

const subjects = () => email.sent.map((message) => message.subject);
const turnMails = () => email.sent.filter((m) => m.subject.startsWith("It's your turn"));
const reminders = () => email.sent.filter((m) => m.subject.startsWith("Reminder"));

async function daily(at: string, secret: string | null = "cron-secret") {
  fixture.setNow(new Date(at));
  const headers: Record<string, string> = secret ? { authorization: `Bearer ${secret}` } : {};
  return runDailyJob(deps, new Request("http://localhost/api/cron/daily", { headers }));
}

async function setFlags(flags: Record<string, unknown>, host = fixture.hostId) {
  return setEmailFlags(deps, host, fixture.gameId, jsonRequest("/flags", "PUT", { flags }));
}

/** Fills today's tally with emails already sent. */
async function alreadySent(n: number, kind: EmailKind = "invite") {
  await deps.db.insert(emailSends).values(Array.from({ length: n }, () => ({ gameId: fixture.gameId, kind, sentAt: deps.now() })));
}

describe("the turn email", () => {
  it("routes the host through their member seat once and applies member email preferences", async () => {
    const [hostSeat] = await deps.db.select().from(members).where(eq(members.hostId, fixture.hostId));
    expect(hostSeat).toBeTruthy();
    expect(await sendToMember(deps, hostSeat!, "your-turn", "Host turn", "It is your turn.", { dedupeKey: "host-turn:1" })).toBe(true);
    expect(await sendToMember(deps, hostSeat!, "your-turn", "Host turn", "It is your turn.", { dedupeKey: "host-turn:1" })).toBe(false);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.to).toBe("host@example.com");
    expect(email.sent[0]!.text).toContain("stop all emails for this game");
    expect(email.sent[0]!.text).not.toContain("remove me and delete my email");
    await deps.db.update(members).set({ emailsStoppedAt: deps.now() }).where(eq(members.id, hostSeat!.id));
    const [stoppedHostSeat] = await deps.db.select().from(members).where(eq(members.id, hostSeat!.id));
    expect(await sendToMember(deps, stoppedHostSeat!, "your-turn", "Host turn", "It is your turn.", { dedupeKey: "host-turn:2" })).toBe(false);
    expect(email.sent).toHaveLength(1);
  });

  it("goes to the first player at the draw, with the deadline in the game's timezone", async () => {
    await fixture.startGame();

    expect(turnMails().map((m) => m.to)).toEqual([fixture.order[0]!.email]);
    expect(turnMails()[0]!.text).toContain("Wednesday 9 December");
    expect(turnMails()[0]!.text).toContain("17:00");
    expect(turnMails()[0]!.text).toContain("remove me and delete my email now");
  });

  it("goes to the next player when a pick is confirmed, and to the player stolen from", async () => {
    await fixture.startGame();
    const [first, second] = fixture.order;
    await fixture.pick(first!, 1);
    expect(turnMails()).toHaveLength(1);
    await fixture.confirm();
    expect(turnMails().map((m) => m.to)).toEqual([first!.email, second!.email]);

    await fixture.steal(second!, 1);

    expect(turnMails().map((m) => m.to)).toEqual([first!.email, second!.email, first!.email]);
  });

  it("goes to the next player when a poll pushes a late one, once however many polls arrive", async () => {
    await fixture.startGame();
    fixture.setNow(new Date("2026-12-09T17:00:00Z"));

    await Promise.all(Array.from({ length: 6 }, () => fixture.dashboard()));

    expect(turnMails().map((m) => m.to)).toEqual([fixture.order[0]!.email, fixture.order[1]!.email]);
  });

  it("is retried by the daily job when sending failed, without failing the action", async () => {
    const send = email.send.bind(email);
    email.send = async () => {
      throw new Error("provider down");
    };
    try {
      await fixture.startGame();
    } finally {
      email.send = send;
    }
    expect(turnMails()).toHaveLength(0);

    await daily("2026-12-08T14:00:00Z");

    expect(turnMails()).toHaveLength(1);
  });
});

describe("the daily job", () => {
  it.each(["2026-12-09T07:00:00Z", "2026-12-09T08:00:00Z", "2026-12-09T09:00:00Z"])(
    "sends the reminder once when it runs at %s, however often",
    async (at) => {
      await fixture.startGame();

      expect((await daily(at)).status).toBe(200);
      await daily(at);
      await Promise.all([daily(at), daily(at)]);

      expect(reminders().map((m) => m.to)).toEqual([fixture.order[0]!.email]);
      expect(turnMails()).toHaveLength(1);
    },
  );

  it("sweeps an overdue turn once and tells the next player", async () => {
    await fixture.startGame();

    await daily("2026-12-10T14:00:00Z");
    await daily("2026-12-10T14:59:00Z");

    expect((await fixture.dashboard()).upNow.memberId).toBe(fixture.order[1]!.id);
    expect(turnMails().map((m) => m.to)).toEqual([fixture.order[0]!.email, fixture.order[1]!.email]);
    expect(reminders()).toHaveLength(0);
  });

  it("sends nothing while a pick waits to be opened", async () => {
    await fixture.startGame();
    await fixture.pick(fixture.order[0]!, 1);

    await daily("2026-12-09T14:00:00Z");

    expect(reminders()).toHaveLength(0);
  });

  it("carries on past a game that fails, and reports it", async () => {
    await fixture.startGame();
    await deps.db.execute(sql`INSERT INTO games (host_id) VALUES (${fixture.hostId})`);
    await deps.db.execute(
      sql`INSERT INTO game_events (game_id, seq, type, payload) SELECT id, 1, 'bad', 'null'::jsonb FROM games WHERE id <> ${fixture.gameId}`,
    );

    const response = await daily("2026-12-09T08:00:00Z");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ games: 2, failed: 1 });
    expect(reminders()).toHaveLength(1);
  });

  it.each([null, "wrong"])("refuses a caller with the secret %s", async (secret) => {
    await fixture.startGame();
    expect((await daily("2026-12-09T08:00:00Z", secret)).status).toBe(401);
    expect(reminders()).toHaveLength(0);
  });

  it("refuses everyone when no secret is configured", async () => {
    const response = await runDailyJob(
      { ...deps, cronSecret: undefined },
      new Request("http://localhost/api/cron/daily", { headers: { authorization: "Bearer undefined" } }),
    );
    expect(response.status).toBe(401);
  });
});

describe("per-game email flags", () => {
  it("are on to begin with, except the types that are off in v1", async () => {
    const response = await getEmailFlags(deps, fixture.hostId, fixture.gameId);
    expect(await response.json()).toEqual({
      flags: {
        invite: true,
        "sign-in-code": true,
        "new-link": true,
        "your-turn": true,
        reminder: true,
        "gift-stolen": false,
        "photo-needed": false,
        "undo-correction": false,
        "game-ended": false,
      },
    });
  });

  it("turn one type off and back on, leaving the others", async () => {
    await setFlags({ "your-turn": false });
    await fixture.startGame();
    expect(turnMails()).toHaveLength(0);
    await daily("2026-12-09T08:00:00Z");
    expect(reminders()).toHaveLength(1);

    // A new turn, begun with the type off, is told once it is back on.
    await daily("2026-12-09T17:00:00Z");
    expect(turnMails()).toHaveLength(0);
    await setFlags({ "your-turn": true });
    await daily("2026-12-09T18:00:00Z");

    expect(turnMails().map((m) => m.to)).toEqual([fixture.order[1]!.email]);
  });

  it("can turn reminders off", async () => {
    await setFlags({ reminder: false });
    await fixture.startGame();

    await daily("2026-12-09T08:00:00Z");

    expect(reminders()).toHaveLength(0);
    expect(turnMails()).toHaveLength(1);
  });

  it("can turn invites off, leaving any earlier link alone", async () => {
    await setFlags({ invite: false });
    const response = await inviteMembers(
      deps,
      fixture.hostId,
      fixture.gameId,
      jsonRequest("/invites", "POST", { emails: ["new@example.com"], permissionToInvite: true }),
    );
    expect((await response.json()).results).toEqual([{ email: "new@example.com", status: "not-sent" }]);
    expect(subjects()).toEqual([]);
    expect(await deps.db.select().from(memberInvites)).toHaveLength(0);
  });

  it("can turn sign-in codes off", async () => {
    await setFlags({ "sign-in-code": false });
    await requestCode();
    expect(subjects()).toEqual([]);
  });

  it.each([[{ nonsense: true }], [{ reminder: "no" }], [{}]])("refuses %o", async (flags) => {
    expect((await setFlags(flags)).status).toBe(422);
  });

  it("belong to the game's host only", async () => {
    const other = await fixture.insertHost("other@example.com");
    expect((await setFlags({ reminder: false }, other.hostId)).status).toBe(404);
    expect((await getEmailFlags(deps, other.hostId, fixture.gameId)).status).toBe(404);
  });
});

async function requestCode() {
  const token = "claimed-link";
  await deps.db.insert(memberInvites).values({ memberId: fixture.ada.id, tokenHash: hashToken(token), expiresAt: new Date("2027-01-01"), usedAt: deps.now() });
  return requestSignInCode(deps, jsonRequest("/code", "POST", { token }));
}

describe("the daily send budget", () => {
  it("never blocks a sign-in code", async () => {
    await alreadySent(DAILY_SEND_LIMIT + 5);

    await requestCode();

    expect(subjects()).toEqual(["Your sign-in code"]);
  });

  it("keeps room for turn emails after everything else has stopped", async () => {
    await alreadySent(DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE - YOUR_TURN_RESERVE);
    await fixture.startGame();
    expect(turnMails()).toHaveLength(1);

    await daily("2026-12-08T14:00:00Z");
    fixture.setNow(new Date("2026-12-08T15:00:00Z"));
    const response = await inviteMembers(
      deps,
      fixture.hostId,
      fixture.gameId,
      jsonRequest("/invites", "POST", { emails: ["new@example.com"], permissionToInvite: true }),
    );
    expect((await response.json()).results[0].status).toBe("not-sent");
  });

  it("holds turn emails back to keep room for codes, and sends them the next day", async () => {
    await alreadySent(DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE);
    await fixture.startGame();
    expect(turnMails()).toHaveLength(0);

    await daily("2026-12-09T00:30:00Z");

    expect(turnMails()).toHaveLength(1);
  });

  it("is not overrun by sends that arrive together", async () => {
    await alreadySent(DAILY_SEND_LIMIT - SIGN_IN_CODE_RESERVE - YOUR_TURN_RESERVE - 1);
    const response = await Promise.all(
      ["a@example.com", "b@example.com", "c@example.com"].map((address) =>
        inviteMembers(deps, fixture.hostId, fixture.gameId, jsonRequest("/invites", "POST", { emails: [address], permissionToInvite: true })),
      ),
    );
    expect(response.every((r) => r.status === 200)).toBe(true);
    expect(email.sent).toHaveLength(1);
  });
});
