import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { gameEvents, games, hosts, members } from "@/db/schema";
import { createTestDeps, jsonRequest } from "../../tests/support";
import { createGame, getHostGame } from "./handlers";
import {
  appointHelper,
  claimInvite,
  emailsSentToday,
  getMe,
  inviteMembers,
  listMembers,
  MEMBER_COOKIE,
  optOut,
  previewInvite,
  renameMember,
  requestSignInCode,
  rotateLink,
  setDisplayName,
  verifySignInCode,
} from "./members";

const { deps, email, close } = createTestDeps();
let hostId: string;
let gameId: string;

beforeEach(async () => {
  await deps.db.execute(sql`TRUNCATE hosts CASCADE`);
  email.reset();
  const [host] = await deps.db
    .insert(hosts)
    .values({ email: "host@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
    .returning({ id: hosts.id });
  hostId = host!.id;
  const created = await createGame(deps, hostId, jsonRequest("/api/games", "POST", { name: "Office exchange" }));
  gameId = (await created.json()).id;
});

afterAll(() => close());

async function invite(body: unknown, host = hostId, game = gameId) {
  return inviteMembers(deps, host, game, jsonRequest(`/api/games/${game}/invites`, "POST", body));
}

describe("inviting players by email", () => {
  it("does not create or invite a second seat when the host invites their own address", async () => {
    const response = await invite({ permissionToInvite: true, emails: ["HOST@example.com"] });
    expect((await response.json()).results).toEqual([{ email: "host@example.com", status: "already-joined" }]);
    expect((await deps.db.select().from(members)).filter((row) => row.hostId === hostId)).toHaveLength(1);
    expect(email.sent).toEqual([]);
  });

  it("sends each address an invite whose link needs a Continue step and carries both opt-out links and the privacy notice", async () => {
    const response = await invite({ permissionToInvite: true, emails: ["Ada@Example.com", "bob@example.com"] });

    expect(response.status).toBe(200);
    expect((await response.json()).results).toEqual([
      { email: "ada@example.com", status: "invited" },
      { email: "bob@example.com", status: "invited" },
    ]);
    expect(email.sent.map((m) => m.to)).toEqual(["ada@example.com", "bob@example.com"]);
    const text = email.sent[0]!.text;
    expect(text).toMatch(/http:\/\/localhost:3000\/invite\?token=[\w-]{20,}/);
    expect(text).toMatch(/http:\/\/localhost:3000\/optout\?member=[\w-]+&kind=stop-emails&token=[\w-]+/);
    expect(text).toMatch(/http:\/\/localhost:3000\/optout\?member=[\w-]+&kind=remove-me&token=[\w-]+/);
    expect(text).toContain("stop all emails for this game");
    expect(text).toContain("remove me and delete my email now");
    expect(text).toContain("http://localhost:3000/privacy");
  });

  it("tells each player not to forward their link, in the invite and in a replacement link", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    expect(email.sent[0]!.text).toContain("do not forward it to anyone");

    await rotateLink(deps, hostId, gameId, await memberIdOf("ada@example.com"));
    expect(email.sent[1]!.text).toContain("do not forward it to anyone");
  });

  it("requires the host to confirm permission to invite", async () => {
    for (const body of [{ emails: ["a@example.com"] }, { permissionToInvite: false, emails: ["a@example.com"] }]) {
      const response = await invite(body);
      expect(response.status).toBe(422);
      expect((await response.json()).error).toBe("permission-required");
    }
    expect(email.sent).toEqual([]);
  });

  it("rejects bad input", async () => {
    expect((await invite({ permissionToInvite: true, emails: [] })).status).toBe(422);
    expect((await invite({ permissionToInvite: true, emails: "a@example.com" })).status).toBe(422);
    expect((await invite({ permissionToInvite: true, emails: Array(51).fill("a@example.com") })).status).toBe(422);
    const response = await invite({ permissionToInvite: true, emails: ["not-an-email", "ok@example.com"] });
    expect((await response.json()).results).toEqual([
      { email: "not-an-email", status: "invalid" },
      { email: "ok@example.com", status: "invited" },
    ]);
    expect(email.sent).toHaveLength(1);
  });

  it("stores each address encrypted with a keyed hash, and nowhere in plaintext", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });

    const rows = (await deps.db.select().from(members)).filter((row) => row.hostId === null);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.emailCiphertext).toBeTruthy();
    expect(rows[0]!.emailHash).toMatch(/^[0-9a-f]{64}$/);
    for (const table of ["members", "member_invites", "member_sessions", "game_events", "games"]) {
      const dump = await deps.db.execute(sql.raw(`SELECT t::text AS row FROM ${table} t`));
      expect(JSON.stringify(dump)).not.toContain("ada@example.com");
    }
    expect(JSON.stringify(await deps.db.select().from(gameEvents))).not.toContain("ada");
  });

  it("never writes an address to the logs", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    await invite({ permissionToInvite: true, emails: ["ada@example.com", "bad address@"] });
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const logged = JSON.stringify(spies.map((s) => s.mock.calls));
    spies.forEach((s) => s.mockRestore());

    expect(logged).not.toContain("ada@example.com");
  });

  it("sends a fresh link instead of a second seat when an unclaimed address is invited again", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const again = await invite({ permissionToInvite: true, emails: ["ADA@example.com"] });

    expect((await again.json()).results).toEqual([{ email: "ada@example.com", status: "resent" }]);
    expect((await deps.db.select().from(members)).filter((row) => row.hostId === null)).toHaveLength(1);
    expect(email.sent).toHaveLength(2);
    const token = (m: { text: string }) => /invite\?token=([\w-]+)/.exec(m.text)![1];
    expect(token(email.sent[0]!)).not.toBe(token(email.sent[1]!));
  });

  it("invites a person, not a player: whether they play is decided only by a gift being registered for them", async () => {
    await invite({ permissionToInvite: true, emails: ["helper@example.com"], plays: false });

    const seat = (await deps.db.select().from(members)).find((row) => row.hostId === null)!;
    expect(seat).not.toHaveProperty("plays");
    // Until they choose a name the seat is only an invitation: nothing in the game can refer to it.
    expect(seat.displayName).toBeNull();
  });

  it("is only for the host of an existing game", async () => {
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });

    expect((await invite({ permissionToInvite: true, emails: ["a@example.com"] }, other!.id)).status).toBe(404);
    expect((await invite({ permissionToInvite: true, emails: ["a@example.com"] }, hostId, "nope")).status).toBe(404);
    const [ended] = await deps.db.insert(games).values({ hostId, endedAt: new Date() }).returning({ id: games.id });
    expect((await invite({ permissionToInvite: true, emails: ["a@example.com"] }, hostId, ended!.id)).status).toBe(404);
    expect(email.sent).toEqual([]);
  });
});

function inviteToken(message: { text: string }): string {
  return /invite\?token=([\w-]+)/.exec(message.text)![1]!;
}

function claim(token: string, d = deps) {
  return claimInvite(d, jsonRequest("/api/invites/claim", "POST", { token }));
}

function cookieOf(response: Response): string {
  return (response.headers.get("set-cookie") ?? "").split(";")[0]!;
}

function asMember(cookie: string, url: string, method: string, body?: unknown): Request {
  const request = jsonRequest(url, method, body);
  request.headers.set("cookie", cookie);
  return request;
}

/** Invites an address, follows the emailed link through Continue, and returns the member's session cookie. */
async function join(address: string, displayName?: string): Promise<string> {
  await invite({ permissionToInvite: true, emails: [address] });
  const response = await claim(inviteToken(email.sent.at(-1)!));
  expect(response.status).toBe(200);
  const cookie = cookieOf(response);
  if (displayName) {
    const named = await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName }));
    expect(named.status).toBe(200);
  }
  return cookie;
}

describe("claiming a seat from the invite link", () => {
  it("only previews the invite until Continue is chosen, so a scanner opening the link burns nothing", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const token = inviteToken(email.sent[0]!);
    const url = `/api/invites/preview?token=${token}`;

    for (let i = 0; i < 3; i++) {
      const preview = await previewInvite(deps, new Request(`http://localhost${url}`));
      expect(preview.status).toBe(200);
      expect(await preview.json()).toEqual({ gameName: "Office exchange" });
    }
    expect((await deps.db.select().from(members)).filter((row) => row.hostId === null)).toMatchObject([{ claimedAt: null }]);

    const claimed = await claim(token);
    expect(claimed.status).toBe(200);
    expect(await claimed.json()).toMatchObject({ needsDisplayName: true });
  });

  it("starts a long-lived secure session and works only once", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const token = inviteToken(email.sent[0]!);

    const response = await claim(token);
    const setCookie = response.headers.get("set-cookie")!;
    expect(setCookie).toContain(`${MEMBER_COOKIE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain(`Max-Age=${90 * 24 * 60 * 60}`);

    const again = await claim(token);
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe("invalid-token");
    expect(again.headers.get("set-cookie")).toBeNull();
  });

  it("tells a second device the link is already claimed, without naming the game", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const token = inviteToken(email.sent[0]!);
    await claim(token);

    const preview = await previewInvite(deps, new Request(`http://localhost/api/invites/preview?token=${token}`));

    expect(preview.status).toBe(200);
    expect(await preview.json()).toEqual({ claimed: true });
  });

  it("treats an unknown link, or one of a member who removed themselves, as invalid", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const token = inviteToken(email.sent[0]!);
    await claim(token);
    await optOutRequest(linkParams(email.sent[0]!, "remove-me"));

    for (const t of ["nonsense", token]) {
      expect((await previewInvite(deps, new Request(`http://localhost/api/invites/preview?token=${t}`))).status).toBe(404);
    }
  });

  it("rejects unknown, empty and expired links", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const token = inviteToken(email.sent[0]!);

    expect((await claim("nonsense")).status).toBe(400);
    expect((await claim("")).status).toBe(400);
    const later = { ...deps, now: () => new Date("2026-12-30T00:00:00Z") };
    expect((await claim(token, later)).status).toBe(400);
  });

  it("an older link stops working once a new one is sent", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });

    expect((await claim(inviteToken(email.sent[0]!))).status).toBe(400);
    expect((await claim(inviteToken(email.sent[1]!))).status).toBe(200);
  });
});

/**
 * Invites an address and claims the link on a first device. Returns the link's token, that device's cookie and the
 * member's opt-out link parameters, then clears the outbox so a test sees only what happens next.
 */
async function firstDevice(address: string, displayName?: string) {
  await invite({ permissionToInvite: true, emails: [address] });
  const message = email.sent.at(-1)!;
  const token = inviteToken(message);
  const cookie = cookieOf(await claim(token));
  if (displayName) await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName }));
  email.reset();
  return { token, cookie, stop: linkParams(message, "stop-emails"), remove: linkParams(message, "remove-me") };
}

function requestCode(token: string, d = deps) {
  return requestSignInCode(d, jsonRequest("/api/signin/request-code", "POST", { token }));
}

function verifyCode(token: string, code: string, d = deps) {
  return verifySignInCode(d, jsonRequest("/api/signin/verify-code", "POST", { token, code }));
}

/** The six digits in the latest sign-in code email. */
function emailedCode(): string {
  return /Your sign-in code is: (\d{6})/.exec(email.sent.at(-1)!.text)![1]!;
}

describe("signing in on a new device", () => {
  it("needs a code emailed to the member, and then starts a session on that device", async () => {
    const { token, cookie: first } = await firstDevice("ada@example.com", "Ada");

    const requested = await requestCode(token);
    expect(requested.status).toBe(200);
    expect(email.sent.map((m) => m.to)).toEqual(["ada@example.com"]);
    expect(email.sent[0]!.text).toMatch(/Your sign-in code is: \d{6}/);
    expect(email.sent[0]!.text).toContain("expires in 10 minutes");
    expect(email.sent[0]!.text).toContain("stop all emails for this game");

    const verified = await verifyCode(token, emailedCode());
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ needsDisplayName: false });
    const setCookie = verified.headers.get("set-cookie")!;
    expect(setCookie).toContain(`${MEMBER_COOKIE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain(`Max-Age=${90 * 24 * 60 * 60}`);

    const second = cookieOf(verified);
    expect(second).not.toBe(first);
    expect((await (await getMe(deps, asMember(second, "/api/me", "GET"))).json()).displayName).toBe("Ada");
    // The first device stays signed in.
    expect((await getMe(deps, asMember(first, "/api/me", "GET"))).status).toBe(200);
  });

  it("answers a request for a code identically whoever the link belongs to, and emails only a real, claimed seat", async () => {
    const real = await firstDevice("ada@example.com", "Ada");
    await invite({ permissionToInvite: true, emails: ["unclaimed@example.com"] });
    const unclaimed = inviteToken(email.sent.at(-1)!);
    const stopped = await firstDevice("stopped@example.com");
    await optOutRequest(stopped.stop);
    const removed = await firstDevice("gone@example.com");
    await optOutRequest(removed.remove);
    email.reset();

    const answers: { status: number; body: unknown }[] = [];
    for (const token of [real.token, unclaimed, stopped.token, removed.token, "nonsense", ""]) {
      const response = await requestCode(token);
      answers.push({ status: response.status, body: await response.json() });
    }

    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]!.status).toBe(200);
    expect(email.sent.map((m) => m.to)).toEqual(["ada@example.com"]);
  });

  it("rejects a wrong code, and says the same about an unknown link", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const real = emailedCode();
    const wrong = real === "000000" ? "000001" : "000000";

    const bad = await verifyCode(token, wrong);
    const unknown = await verifyCode("nonsense", real);

    expect(bad.status).toBe(400);
    expect(bad.headers.get("set-cookie")).toBeNull();
    expect(await bad.json()).toEqual({ error: "invalid-code" });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "invalid-code" });
  });

  it("will not let a code from one member sign in another", async () => {
    const ada = await firstDevice("ada@example.com");
    const bob = await firstDevice("bob@example.com");
    await requestCode(ada.token);

    expect((await verifyCode(bob.token, emailedCode())).status).toBe(400);
  });

  it("rejects a code after 10 minutes but accepts it just before", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const code = emailedCode();
    const at = (minutes: number, seconds = 0) => ({
      ...deps,
      now: () => new Date(deps.now().getTime() + minutes * 60_000 + seconds * 1000),
    });

    expect((await verifyCode(token, code, at(10, 1))).status).toBe(400);
    expect((await verifyCode(token, code, at(9, 59))).status).toBe(200);
  });

  it("allows 5 attempts: the right code on the fifth works, on the sixth it does not", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const code = emailedCode();
    const wrong = code === "000000" ? "000001" : "000000";

    for (let i = 0; i < 4; i++) expect((await verifyCode(token, wrong)).status).toBe(400);
    expect((await verifyCode(token, code)).status).toBe(200);

    await requestCode(token);
    const second = emailedCode();
    const wrong2 = second === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) expect((await verifyCode(token, wrong2)).status).toBe(400);
    const late = await verifyCode(token, second);
    expect(late.status).toBe(400);
    expect(late.headers.get("set-cookie")).toBeNull();
  });

  it("works once", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const code = emailedCode();

    expect((await verifyCode(token, code)).status).toBe(200);
    expect((await verifyCode(token, code)).status).toBe(400);
  });

  it("is replaced by a newer code, which the older one cannot be used after", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const older = emailedCode();
    // Space the requests out so rate limiting is not what rejects the older code.
    const later = { ...deps, now: () => new Date(deps.now().getTime() + 5 * 60_000) };
    await requestCode(token, later);
    const newer = emailedCode();
    expect(newer).not.toBe(older);

    expect((await verifyCode(token, older, later)).status).toBe(400);
    expect((await verifyCode(token, newer, later)).status).toBe(200);
  });

  it("limits code requests to 3 an hour, answering the same but sending nothing more", async () => {
    const { token } = await firstDevice("ada@example.com");
    const at = (minutes: number) => ({ ...deps, now: () => new Date(deps.now().getTime() + minutes * 60_000) });

    const answers = [];
    for (const minutes of [0, 1, 2, 3, 30]) {
      const response = await requestCode(token, at(minutes));
      answers.push({ status: response.status, body: await response.json() });
    }

    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(email.sent).toHaveLength(3);
    // A blocked request does not cancel the code already sent (the last one issued, at minute 2, lasts until minute 12).
    expect((await verifyCode(token, emailedCode(), at(5))).status).toBe(200);
  });

  it("lets a member ask again once the hour has passed", async () => {
    const { token } = await firstDevice("ada@example.com");
    const at = (minutes: number) => ({ ...deps, now: () => new Date(deps.now().getTime() + minutes * 60_000) });

    for (const minutes of [0, 1, 2, 3]) await requestCode(token, at(minutes));
    expect(email.sent).toHaveLength(3);
    await requestCode(token, at(63));

    expect(email.sent).toHaveLength(4);
  });

  it("limits code requests to 10 a day", async () => {
    const { token } = await firstDevice("ada@example.com");
    const at = (minutes: number) => ({ ...deps, now: () => new Date(deps.now().getTime() + minutes * 60_000) });

    // Four bursts of three, an hour apart: only the first ten requests of the day send mail.
    for (const hour of [0, 1, 2, 3]) for (const minute of [0, 1, 2]) await requestCode(token, at(hour * 61 + minute));
    expect(email.sent).toHaveLength(10);

    await requestCode(token, at(23 * 60));
    expect(email.sent).toHaveLength(10);
    await requestCode(token, at(24 * 60 + 5));
    expect(email.sent).toHaveLength(11);
  });

  it("counts requests per member, not per game", async () => {
    const ada = await firstDevice("ada@example.com");
    const bob = await firstDevice("bob@example.com");

    for (let i = 0; i < 4; i++) await requestCode(ada.token);
    await requestCode(bob.token);

    expect(email.sent.filter((m) => m.to === "bob@example.com")).toHaveLength(1);
  });

});

async function memberIdOf(address: string): Promise<string> {
  const body = await (await listMembers(deps, hostId, gameId)).json();
  // People in the game, then invitations still waiting for a name.
  const listed = [...body.members, ...body.invitations] as { id: string; email: string | null }[];
  return listed.find((m) => m.email === address)!.id;
}

function rotate(memberId: string, host = hostId, game = gameId) {
  return rotateLink(deps, host, game, memberId);
}

describe("rotating a player's link", () => {
  it("kills the old link and everything signed in with it, and emails the player a new one", async () => {
    const { token, cookie } = await firstDevice("ada@example.com", "Ada");
    await requestCode(token);
    const staleCode = emailedCode();
    email.reset();

    const response = await rotate(await memberIdOf("ada@example.com"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "rotated", emailed: true });
    // The old link is dead for every purpose.
    expect((await previewInvite(deps, new Request(`http://localhost/api/invites/preview?token=${token}`))).status).toBe(404);
    expect((await claim(token)).status).toBe(400);
    expect((await requestCode(token)).status).toBe(200);
    expect((await verifyCode(token, staleCode)).status).toBe(400);
    expect((await getMe(deps, asMember(cookie, "/api/me", "GET"))).status).toBe(401);
    // The player gets a new one by email, and it works.
    expect(email.sent.map((m) => m.to)).toEqual(["ada@example.com"]);
    const fresh = inviteToken(email.sent[0]!);
    expect(fresh).not.toBe(token);
    const claimed = await claim(fresh);
    expect(claimed.status).toBe(200);
    expect(await claimed.json()).toMatchObject({ needsDisplayName: false });
  });

  it("closes a code asked for before the rotation, even for the new link", async () => {
    const { token } = await firstDevice("ada@example.com");
    await requestCode(token);
    const staleCode = emailedCode();
    await rotate(await memberIdOf("ada@example.com"));
    const fresh = inviteToken(email.sent.at(-1)!);
    await claim(fresh);

    expect((await verifyCode(fresh, staleCode)).status).toBe(400);
  });

  it("works on a link that was never claimed", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const old = inviteToken(email.sent[0]!);

    expect((await rotate(await memberIdOf("ada@example.com"))).status).toBe(200);

    expect((await claim(old)).status).toBe(400);
    expect((await claim(inviteToken(email.sent.at(-1)!))).status).toBe(200);
  });

  it("never shows the host the new link", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const response = await rotate(await memberIdOf("ada@example.com"));

    const fresh = inviteToken(email.sent.at(-1)!);
    expect(JSON.stringify(await response.json())).not.toContain(fresh);
    expect(JSON.stringify(await (await listMembers(deps, hostId, gameId)).json())).not.toContain(fresh);
  });

  it("still kills the link of someone who stopped emails, but sends nothing and says so", async () => {
    const { token, stop } = await firstDevice("ada@example.com");
    await optOutRequest(stop);

    const response = await rotate(await memberIdOf("ada@example.com"));

    expect(await response.json()).toEqual({ status: "rotated", emailed: false });
    expect(email.sent).toEqual([]);
    expect((await claim(token)).status).toBe(400);
  });

  it("is only for the host of that game, and only for its current members", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const ada = await memberIdOf("ada@example.com");
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });
    const otherGame = (await (await createGame(deps, other!.id, jsonRequest("/api/games", "POST", { name: "Theirs" }))).json()).id;
    email.reset();

    expect((await rotate(ada, other!.id)).status).toBe(404);
    expect((await rotate(ada, other!.id, otherGame)).status).toBe(404);
    expect((await rotate(ada, hostId, otherGame)).status).toBe(404);
    expect((await rotate("not-a-uuid")).status).toBe(404);
    expect((await rotate("6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a11")).status).toBe(404);
    expect(email.sent).toEqual([]);
    const ended = await deps.db.update(games).set({ endedAt: new Date() }).where(eq(games.id, gameId)).returning({ id: games.id });
    expect(ended).toHaveLength(1);
    expect((await rotate(ada)).status).toBe(404);
  });

  it("will not rotate the link of someone who removed themselves", async () => {
    const { remove } = await firstDevice("ada@example.com");
    const ada = await memberIdOf("ada@example.com");
    await optOutRequest(remove);

    expect((await rotate(ada)).status).toBe(404);
    expect(email.sent).toEqual([]);
  });
});

async function emailsToday(d = deps, host = hostId, game = gameId) {
  const response = await emailsSentToday(d, host, game);
  return { status: response.status, body: await response.json() };
}

describe("how many emails were sent today", () => {
  it("starts at zero", async () => {
    expect(await emailsToday()).toEqual({ status: 200, body: { date: "2026-12-08", sent: 0 } });
  });

  it("counts every email sent to the game's members: invites, sign-in codes and new links", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com", "bob@example.com"] });
    expect((await emailsToday()).body.sent).toBe(2);

    const { token } = await firstDevice("cy@example.com");
    await requestCode(token);
    await rotate(await memberIdOf("cy@example.com"));
    // Cy's invite, sign-in code and new link are three more.
    expect((await emailsToday()).body.sent).toBe(5);
  });

  it("leaves out emails that were not sent: stopped members and rate-limited code requests", async () => {
    const { token, stop } = await firstDevice("ada@example.com");
    const before = (await emailsToday()).body.sent;
    for (let i = 0; i < 5; i++) await requestCode(token);
    expect((await emailsToday()).body.sent).toBe(before + 3);

    await optOutRequest(stop);
    await requestCode(token);
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    expect((await emailsToday()).body.sent).toBe(before + 3);
  });

  it("counts only this game, and only today in UTC", async () => {
    const second = (await (await createGame(deps, hostId, jsonRequest("/api/games", "POST", { name: "Second" }))).json()).id;
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await invite({ permissionToInvite: true, emails: ["bob@example.com", "cy@example.com"] }, hostId, second);
    expect((await emailsToday()).body.sent).toBe(1);
    expect((await emailsToday(deps, hostId, second)).body.sent).toBe(2);

    const justBeforeMidnight = { ...deps, now: () => new Date("2026-12-08T23:59:59Z") };
    const justAfterMidnight = { ...deps, now: () => new Date("2026-12-09T00:00:00Z") };
    expect((await emailsToday(justBeforeMidnight)).body).toEqual({ date: "2026-12-08", sent: 1 });
    expect((await emailsToday(justAfterMidnight)).body).toEqual({ date: "2026-12-09", sent: 0 });
  });

  it("is only for the host of that game, and carries no addresses", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });

    expect((await emailsToday(deps, other!.id)).status).toBe(404);
    expect((await emailsToday(deps, hostId, "not-a-uuid")).status).toBe(404);
    expect(JSON.stringify((await emailsToday()).body)).not.toContain("@");
  });
});

function rename(memberId: string, displayName: unknown, host = hostId, game = gameId) {
  return renameMember(deps, host, game, memberId, jsonRequest(`/api/games/${game}/members/${memberId}`, "PATCH", { displayName }));
}

describe("the host renaming a player", () => {
  it("changes the name everyone sees, tidied the way a player's own choice is", async () => {
    const cookie = await firstDevice("ada@example.com", "Ad").then((d) => d.cookie);
    const ada = await memberIdOf("ada@example.com");

    const response = await rename(ada, "  Ada   Lovelace ");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ displayName: "Ada Lovelace" });
    expect((await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json()).displayName).toBe("Ada Lovelace");
    expect((await (await listMembers(deps, hostId, gameId)).json()).members.find((m: { email: string | null }) => m.email === "ada@example.com").displayName).toBe("Ada Lovelace");
  });

  it("cannot name an invitation: someone is in the game only once they have entered a name themselves", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await firstDevice("bob@example.com");

    for (const address of ["ada@example.com", "bob@example.com"]) {
      expect((await rename(await memberIdOf(address), "Someone")).status, address).toBe(404);
    }
    expect((await deps.db.select().from(members)).filter((m) => m.displayName === "Someone")).toEqual([]);
  });

  it("keeps names unique within the game, ignoring case", async () => {
    await firstDevice("ada@example.com", "Ada");
    await firstDevice("bob@example.com", "Bob");
    const bob = await memberIdOf("bob@example.com");

    const clash = await rename(bob, "ADA");
    expect(clash.status).toBe(409);
    expect((await clash.json()).error).toBe("display-name-taken");
    expect((await rename(bob, "BOB")).status).toBe(200);
  });

  it("must be 1 to 40 visible characters", async () => {
    await firstDevice("ada@example.com", "Ada");
    const ada = await memberIdOf("ada@example.com");

    for (const displayName of ["", "   ", "x".repeat(41), "bad\nname", 5, undefined]) {
      expect((await rename(ada, displayName)).status).toBe(422);
    }
  });

  it("is only for the host of that game, and only for its current members", async () => {
    const { remove } = await firstDevice("ada@example.com", "Ada");
    const ada = await memberIdOf("ada@example.com");
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });

    expect((await rename(ada, "Mine", other!.id)).status).toBe(404);
    expect((await rename("not-a-uuid", "Mine")).status).toBe(404);
    expect((await rename("6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a11", "Mine")).status).toBe(404);
    await optOutRequest(remove);
    expect((await rename(ada, "Mine")).status).toBe(404);
  });
});

describe("display names", () => {
  it("are chosen after claiming and shown back to the member", async () => {
    const cookie = await join("ada@example.com");
    expect((await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json()).displayName).toBeNull();

    const named = await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName: "  Ada   L  " }));

    expect(named.status).toBe(200);
    expect((await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json()).displayName).toBe("Ada L");
  });

  it("are unique within the game, ignoring case, but may be reused in another game", async () => {
    await join("ada@example.com", "Ada");
    const bob = await join("bob@example.com");

    const clash = await setDisplayName(deps, asMember(bob, "/api/me/display-name", "POST", { displayName: "ADA" }));
    expect(clash.status).toBe(409);
    expect((await clash.json()).error).toBe("display-name-taken");

    const second = await createGame(deps, hostId, jsonRequest("/api/games", "POST", { name: "Second" }));
    const secondId = (await second.json()).id;
    await invite({ permissionToInvite: true, emails: ["cy@example.com"] }, hostId, secondId);
    const cy = cookieOf(await claim(inviteToken(email.sent.at(-1)!)));
    expect((await setDisplayName(deps, asMember(cy, "/api/me/display-name", "POST", { displayName: "ada" }))).status).toBe(200);
  });

  it("lets a member keep or change their own name", async () => {
    const cookie = await join("ada@example.com", "Ada");

    expect((await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName: "ada" }))).status).toBe(200);
    expect((await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName: "Ada Lovelace" }))).status).toBe(200);
  });

  it("must be 1 to 40 visible characters", async () => {
    const cookie = await join("ada@example.com");

    for (const displayName of ["", "   ", "x".repeat(41), "bad\nname", 5]) {
      const response = await setDisplayName(deps, asMember(cookie, "/api/me/display-name", "POST", { displayName }));
      expect(response.status).toBe(422);
    }
  });

  it("need a signed-in member", async () => {
    expect((await setDisplayName(deps, jsonRequest("/api/me/display-name", "POST", { displayName: "Ada" }))).status).toBe(401);
    expect((await getMe(deps, jsonRequest("/api/me", "GET"))).status).toBe(401);
    expect((await getMe(deps, asMember(`${MEMBER_COOKIE}=forged`, "/api/me", "GET"))).status).toBe(401);
  });
});

describe("what a member sees", () => {
  it("is the board and the names of the others, never an email address", async () => {
    const ada = await join("ada@example.com", "Ada");
    await join("bob@example.com", "Bob");
    await join("cy@example.com");

    const me = await (await getMe(deps, asMember(ada, "/api/me", "GET"))).json();

    expect(me).toMatchObject({ displayName: "Ada", player: false, helper: false, game: { id: gameId, board: { name: "Office exchange" } } });
    // Cy has taken the link but not chosen a name, so is not in the game and is not listed.
    expect(me.members).toEqual([
      { id: expect.any(String), displayName: "Host", player: false, host: true, helper: false },
      { id: expect.any(String), displayName: "Ada", player: false, host: false, helper: false },
      { id: expect.any(String), displayName: "Bob", player: false, host: false, helper: false },
    ]);
    expect(JSON.stringify(me)).not.toMatch(/@example\.com/);
  });
});

function linkParams(message: { text: string }, kind: "stop-emails" | "remove-me") {
  const match = new RegExp(`optout\\?member=([\\w-]+)&kind=${kind}&token=([\\w-]+)`).exec(message.text)!;
  return { member: match[1]!, kind, token: match[2]! };
}

function optOutRequest(body: unknown) {
  return optOut(deps, jsonRequest("/api/optout", "POST", body));
}

describe("opting out from an email", () => {
  it("'stop all emails for this game' ends all further mail to that member, from any email", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    // The link from the first, already superseded, email still works.
    const response = await optOutRequest(linkParams(email.sent[0]!, "stop-emails"));
    expect(response.status).toBe(200);

    email.reset();
    const again = await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    expect((await again.json()).results).toEqual([{ email: "ada@example.com", status: "emails-stopped" }]);
    expect(email.sent).toEqual([]);
    expect((await deps.db.select().from(members)).find((row) => row.hostId === null)!.emailsStoppedAt).not.toBeNull();
  });

  it("'remove me and delete my email now' erases the address, ends the session and frees the name", async () => {
    const cookie = await join("ada@example.com", "Ada");
    const params = linkParams(email.sent[0]!, "remove-me");

    const response = await optOutRequest(params);

    expect(response.status).toBe(200);
    const row = (await deps.db.select().from(members)).find((item) => item.hostId === null);
    expect(row).toMatchObject({ emailCiphertext: null, emailHash: null, displayName: null, displayNameKey: null });
    expect(row!.removedAt).not.toBeNull();
    expect((await getMe(deps, asMember(cookie, "/api/me", "GET"))).status).toBe(401);
    expect(await optOutRequest(params).then((r) => r.status)).toBe(200);

    const bob = await join("bob@example.com");
    expect((await setDisplayName(deps, asMember(bob, "/api/me/display-name", "POST", { displayName: "Ada" }))).status).toBe(200);
  });

  it("a removed member's old invite link no longer works", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await optOutRequest(linkParams(email.sent[0]!, "remove-me"));

    expect((await claim(inviteToken(email.sent[0]!))).status).toBe(400);
  });

  it("refuses forged links: wrong token, wrong kind, unknown member", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    const stop = linkParams(email.sent[0]!, "stop-emails");

    for (const body of [
      { ...stop, token: "forged" },
      { ...stop, kind: "remove-me" },
      { ...stop, member: "6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a11" },
      { ...stop, kind: "other" },
      { ...stop, member: "not-a-uuid" },
    ]) {
      expect((await optOutRequest(body)).status).toBe(400);
    }
    expect((await deps.db.select().from(members)).find((row) => row.hostId === null)).toMatchObject({ emailsStoppedAt: null, removedAt: null });
  });
});

describe("the host's view of members", () => {
  it("shows addresses to the host and to nobody else", async () => {
    const cookie = await join("ada@example.com", "Ada");
    await invite({ permissionToInvite: true, emails: ["bob@example.com"] });

    const response = await listMembers(deps, hostId, gameId);

    expect(response.status).toBe(200);
    const body = await response.json();
    // People in the game, and apart from them the invitations still waiting for a name: addresses, never people.
    expect(body.members).toEqual([
      { id: expect.any(String), host: true, email: "host@example.com", displayName: "Host", player: false, helper: false, emailsStopped: false, outOfGame: false },
      { id: expect.any(String), host: false, email: "ada@example.com", displayName: "Ada", player: false, helper: false, emailsStopped: false, outOfGame: false },
    ]);
    expect(body.invitations).toEqual([{ id: expect.any(String), email: "bob@example.com", opened: false, emailsStopped: false }]);
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });
    expect((await listMembers(deps, other!.id, gameId)).status).toBe(404);
    // A player's own view carries no addresses at all.
    expect(JSON.stringify(await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json())).not.toContain("@");
  });

  it("leaves out members who removed themselves", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    await optOutRequest(linkParams(email.sent[0]!, "remove-me"));

    expect((await (await listMembers(deps, hostId, gameId)).json()).members.map((m: { host: boolean }) => m.host)).toEqual([true]);
  });
});

describe("appointing helpers", () => {
  /** The people in the game other than the host, by order of arrival. */
  async function memberIds() {
    return (await (await listMembers(deps, hostId, gameId)).json()).members.filter((m: { host: boolean }) => !m.host).map((m: { id: string }) => m.id) as string[];
  }
  async function invitationIds() {
    return (await (await listMembers(deps, hostId, gameId)).json()).invitations.map((m: { id: string }) => m.id) as string[];
  }
  function appoint(memberId: string, version: number, host = hostId) {
    return appointHelper(deps, host, gameId, jsonRequest(`/api/games/${gameId}/helpers`, "POST", { memberId, version }));
  }

  it("rejects appointing the host seat as a helper", async () => {
    const [hostSeat] = await deps.db.select({ id: members.id }).from(members).where(eq(members.hostId, hostId));
    const response = await appoint(hostSeat!.id, 1);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "host-cannot-be-helper" });
  });

  it("lets the host appoint any person in the game, whether or not they play", async () => {
    await join("ada@example.com", "Ada");
    await join("bob@example.com", "Bob");
    const [ada, bob] = await memberIds();

    const first = await appoint(ada!, 1);
    expect(first.status).toBe(200);
    expect((await first.json()).board.helpers).toEqual([ada]);
    const second = await appoint(bob!, 2);
    expect((await second.json()).board).toMatchObject({ helpers: [ada, bob], version: 3 });
  });

  it("lets a player be a helper, and they stay a player", async () => {
    const cookie = await join("ada@example.com", "Ada");
    const [ada] = await memberIds();
    await deps.db.insert(gameEvents).values({
      gameId,
      seq: 2,
      type: "GiftRegistered",
      payload: { type: "GiftRegistered", number: 1, label: "Gift 1", broughtBy: ada, photoKey: "k", altText: "", at: new Date().toISOString() },
    });

    expect((await appoint(ada!, 2)).status).toBe(200);

    const me = await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json();
    expect(me).toMatchObject({ player: true, helper: true });
  });

  it("will not appoint an invitation that has no name: it is not in the game yet", async () => {
    await invite({ permissionToInvite: true, emails: ["ada@example.com"] });
    // Bob has used his link and holds a session, but has not chosen a name.
    await join("bob@example.com");
    const ids = await invitationIds();
    expect(ids).toHaveLength(2);

    for (const id of ids) {
      const response = await appoint(id, 1);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "unknown-member" });
    }
    expect((await (await getHostGame(deps, hostId, gameId)).json()).board.helpers).toEqual([]);
  });

  it("works on the fly, in the middle of the game", async () => {
    await join("ada@example.com", "Ada");
    await join("bob@example.com", "Bob");
    const [ada, bob] = await memberIds();
    await deps.db.insert(gameEvents).values({
      gameId,
      seq: 2,
      type: "TurnStarted",
      payload: { type: "TurnStarted", memberId: ada, at: new Date().toISOString() },
    });

    expect((await appoint(bob!, 2)).status).toBe(200);
  });

  it("shows up as helper in the member's own view, and still hides addresses", async () => {
    const cookie = await join("ada@example.com", "Ada");
    const [ada] = await memberIds();
    await appoint(ada!, 1);

    const me = await (await getMe(deps, asMember(cookie, "/api/me", "GET"))).json();

    expect(me.helper).toBe(true);
    expect(me.members.find((m: { id: string }) => m.id === ada).helper).toBe(true);
    expect(JSON.stringify(me)).not.toContain("@");
  });

  it("rejects strangers, repeats and stale versions", async () => {
    await join("ada@example.com", "Ada");
    const [ada] = await memberIds();
    const [other] = await deps.db
      .insert(hosts)
      .values({ email: "other@example.com", passwordHash: "unused", emailVerifiedAt: new Date() })
      .returning({ id: hosts.id });

    expect((await appoint(ada!, 1, other!.id)).status).toBe(404);
    expect((await appoint("6f0c3c53-2f5f-4c7e-9a38-0b1f4f7f5a11", 1)).status).toBe(422);
    expect((await appoint("nonsense", 1)).status).toBe(422);
    const stale = await appoint(ada!, 0);
    expect(stale.status).toBe(409);
    expect((await stale.json()).board.version).toBe(1);
    await appoint(ada!, 1);
    const repeat = await appoint(ada!, 2);
    expect(repeat.status).toBe(422);
    expect((await repeat.json()).error).toBe("already-helper");
  });

  it("will not appoint someone who has removed themselves", async () => {
    await join("ada@example.com", "Ada");
    const [ada] = await memberIds();
    await optOutRequest(linkParams(email.sent[0]!, "remove-me"));

    expect((await appoint(ada!, 1)).status).toBe(422);
  });
});

