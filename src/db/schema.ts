import { bigserial, check, customType, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** A host's account. Only the argon2id hash of the password is ever stored. */
export const hosts = pgTable("hosts", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Always stored lower-cased and trimmed. */
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One-time emailed tokens (verify email, reset password). Only the SHA-256 of the token is stored. */
export const hostTokens = pgTable("host_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  hostId: uuid("host_id")
    .notNull()
    .references(() => hosts.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["verify-email", "reset-password"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Login sessions. The cookie carries the raw token; only its SHA-256 is stored. */
export const hostSessions = pgTable("host_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  hostId: uuid("host_id")
    .notNull()
    .references(() => hosts.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const games = pgTable("games", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Deleting the host's account deletes their games (and, through the cascade, each game's events). */
  hostId: uuid("host_id")
    .notNull()
    .references(() => hosts.id, { onDelete: "cascade" }),
  /** Set when the game ends. A game with no end date is active and counts toward the host's limit of three. */
  endedAt: timestamp("ended_at", { withTimezone: true }),
  /** Set when the game is purged, 7 days after it ended. Only the host's stub is left: this row's name and end date. */
  purgedAt: timestamp("purged_at", { withTimezone: true }),
  /** The game's name, copied here by the purge because the event log that held it is deleted. Null until then. */
  stubName: text("stub_name"),
  /** The email types the host has switched on or off, by kind. A kind not named here follows its default. */
  emailFlags: jsonb("email_flags").$type<Record<string, boolean>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("games_id_host_id").on(t.id, t.hostId)]);



/** Append-only event log. Board state is always derived from these rows. */
export const gameEvents = pgTable(
  "game_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("game_events_game_seq").on(t.gameId, t.seq)],
);

/**
 * A seat in one game. The address is stored only encrypted (`emailCiphertext`) plus a keyed hash
 * for lookups; both are cleared when a member removes themselves. The host seat is permanent while its game exists,
 * and its `hostId` links it to the owning host account. Whether a member is a helper lives in the event log, not here.
 * A seat is only a person in the game once it has a name (see `displayName`); before that it is an invitation.
 */
export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** Present only on the unique member seat belonging to this game host account. */
    hostId: uuid("host_id"),
    emailCiphertext: text("email_ciphertext"),
    emailHash: text("email_hash"),
    /**
     * Chosen after the invite link is used. A seat with no name is an invitation, not a person in the game: it is
     * never listed, drawn, tagged with a gift or made a helper. Whether someone is a player is not stored either: it
     * is derived from the gifts they brought.
     */
    displayName: text("display_name"),
    /** The display name, lower-cased, so names are unique within a game regardless of case. */
    displayNameKey: text("display_name_key"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** Set by "stop all emails for this game": nothing more is sent to this member. */
    emailsStoppedAt: timestamp("emails_stopped_at", { withTimezone: true }),
    /** Set by "remove me and delete my email now". */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.gameId, t.hostId], foreignColumns: [games.id, games.hostId], name: "members_game_host_fk" }).onDelete("cascade"),
    uniqueIndex("members_game_host").on(t.gameId).where(sql`${t.hostId} is not null`),
    // Null until the member chooses one (an invited or departed seat has none), but never blank.
    check("members_display_name_not_blank", sql`${t.displayName} is null or ${t.displayName} ~ '[^[:space:]]'`),
    unique("members_game_email_hash").on(t.gameId, t.emailHash),
    uniqueIndex("members_game_display_name").on(t.gameId, t.displayNameKey).where(sql`${t.displayNameKey} is not null`),
    // A name and its lookup key exist together or not at all.
    check("members_name_and_key_together", sql`(${t.displayName} is null) = (${t.displayNameKey} is null)`),
    // The host is a person in their own game from the moment it exists.
    check("members_host_is_named", sql`${t.hostId} is null or ${t.displayName} is not null`),
  ],
);

/** Invite links. Only the SHA-256 of the token is stored; a link works once, and only after Continue. */
export const memberInvites = pgTable("member_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  memberId: uuid("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * An emailed six-digit code that signs a member in on an additional device. Only a keyed hash of the code is stored.
 * It lasts 10 minutes, allows 5 attempts and works once. A member has at most one open code: asking for a new one
 * closes the old. Closed rows stay, because they are how requests are counted for rate limiting.
 */
export const memberLoginCodes = pgTable(
  "member_login_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** Set when the code is used, or replaced by a newer one. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Taken from the app's clock, like every other time the server records. */
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("member_login_codes_member_created").on(t.memberId, t.createdAt),
    uniqueIndex("member_login_codes_one_open").on(t.memberId).where(sql`${t.closedAt} is null`),
  ],
);

/**
 * One row for every email sent to a member: which game, what kind and when, never to whom. It exists so the host
 * can see how many were sent today, to keep within the daily send budget, and to send a one-off email only once.
 * Rows go with the game.
 */
export const emailSends = pgTable(
  "email_sends",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["invite", "sign-in-code", "new-link", "your-turn", "reminder", "gift-stolen", "photo-needed", "undo-correction", "game-ended"],
    }).notNull(),
    /** Names the one occasion an email is for, when it must be sent at most once. Null for the rest. */
    dedupeKey: text("dedupe_key"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("email_sends_game_sent").on(t.gameId, t.sentAt),
    index("email_sends_sent").on(t.sentAt),
    unique("email_sends_game_dedupe").on(t.gameId, t.dedupeKey),
  ],
);

export type EmailKind = (typeof emailSends.$inferInsert)["kind"];

/** A player's long-lived session. The cookie carries the raw token; only its SHA-256 is stored. */
export const memberSessions = pgTable("member_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  memberId: uuid("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

/**
 * Gift photos, kept privately in the database. Nothing here is ever served directly: the app hands a photo out
 * only through a signed, 15-minute link to a member of the game. Rows go with their game, so deleting a host's
 * account deletes their photos too.
 */
export const giftPhotos = pgTable("gift_photos", {
  key: text("key").primaryKey(),
  gameId: uuid("game_id")
    .notNull()
    .references(() => games.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  bytes: bytea("bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
