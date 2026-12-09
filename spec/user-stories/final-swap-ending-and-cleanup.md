### Final swap, ending and cleanup
86. As a player in the first x% by original draw position, I want an optional final swap, so that an early position isn't a disadvantage.
87. As a player, I want final swaps to go in reverse draw order and exchange gifts one-for-one, so that the rule is predictable.
88. As a player, I want locked gifts excluded from final swaps and final swaps not to affect steal counts, so that locks stay meaningful.
89. As a host, I want the final-swap eligibility recomputed when players leave, so that it reflects who is actually still playing.
90. As a host, I want to end the game explicitly, so that the reveal happens when everyone is ready.
91. As a player, I want a reveal showing who brought what, plus any unclaimed gifts, so that the game ends with the fun part.
92. As a helper, I want to open and photograph unclaimed gifts at the end, so that they are part of the reveal.
93. As a player, I want all photos, emails, names and logs deleted 7 days after the game ends, so that my data doesn't linger.
94. As a host, I want to keep only a stub (name and date) of finished games, so that I can see my history.

## Implementation Decisions

**Product shape and stack**
- Mobile-first web app, installable later as a PWA. Server-rendered TypeScript web framework on Vercel's free plan, hosted Postgres on Neon's free plan with a type-safe query layer, private object storage for photos (Cloudflare R2 or Vercel Blob), and an email API provider (Resend) sending from a verified domain the owner will purchase. All on free tiers for v1; the owner will upgrade when the app is announced.
- Target: v1 complete by December 8, 2026, for a first game of about 15 players. Gift collection and photographing around December 4 to 5, invites around December 3 to 5, with a dry run beforehand.

**Core module: game engine**
- A pure module that decides everything about the game. It takes the game's event history, a command, the acting member and the current time, and returns the new events or a rejection. It holds no database, clock or network access; time is passed in.
- All of these live in the engine: the turn state machine, steal counting and locking against the rules version in force, pick-pending and confirmation, the working-day clock (deadline, reminder due, push to end, double-miss flag), final-swap eligibility and execution, undo with its limits, off-boarding and removal effects, draw (seeded shuffle with original positions kept), and the permission table.
- Board state is always derived from the append-only event log. The log is also the audit trail.
- Every command carries the game's current version. A command based on a stale version is rejected with the latest state.
- The auto-push and reminder logic is idempotent so that repeated or concurrent checks can't apply it twice.

**Roles and permissions**
- Roles are per-game memberships layered on top of being a player. The host also may play. A helper may be a non-playing member. Nobody can oversee (confirm) their own turn.
- Host: create and configure the game; versioned rule edits; run the draw; end the game; see emails; rotate links; appoint and remove helpers (including on the fly); remove players; direct edits (holder, lock state, move a turn); unlimited undo; handle double-missed turns; confirm with a photo-to-follow placeholder.
- Helper: photograph gifts, tag who brought them, confirm picks with a photo, add or edit alt text at any time, and undo back to the start of today's working hours. Helpers cannot skip, push, edit holders, or see emails. There is no on-duty toggle.
- Player: pick, steal, final swap if eligible, off-board themselves, view the dashboard.

**Game rules and lifecycle**
- Lifecycle: setup, registration, drawn and in progress, final swap, ended, purged.
- Rule settings per game: steal limit before lock, immediate steal-back, repeat-steal from the same person, max steals per chain, early locking, final-swap percentage, timezone, working days, working hours, reminder send time, and deadline length (default one working day). Rules are stored as numbered versions applying going forward only. The final-swap percentage is visible from the start and frozen when the last regular turn begins.
- Draw: allowed when gifts are at least players; blocked with a host override otherwise. Spare gifts stay wrapped and are listed as unclaimed at the reveal. Original draw positions are permanent.
- Pick of an unopened gift is pending until a helper or the host confirms it with a photo; the active player cannot confirm. The turn clock does not run during the pending period. The next player's clock starts at confirmation. A stolen gift passes immediately; the stolen-from player acts next, then order resumes.
- Deadline: a working-day clock in the game's single timezone. Reminder at the next working morning; push to the end of the order at the deadline; a second miss flags the host, who picks for the player. Lazy deadline checks run on dashboard polls and actions; a daily job covers quiet periods.
- Undo: helpers one step at a time (last first) back to the start of today's working hours; the host without limit. An undone open leaves the gift revealed and unowned, returns to the same player's turn, and anyone may take it as a free pick. Every undo sends a correction email (when that email type is enabled).
- Final swap: eligible players are the first ceil(x%) by original draw position among current members, acting in reverse draw order. Optional per player. A direct one-for-one exchange with the holder of an unlocked gift; no effect on steal counts or locks. x of zero disables it.
- Removal: a player's own off-boarding chooses keep or withdraw for the gift they brought and deletes their email immediately. A host removal lets the host choose (default keep); the email is deleted at the normal purge. A withdrawn held gift gives its holder an extra turn immediately after the current turn completes, never interrupting a pending pick. A removed player's held gift becomes opened and unowned. Eligibility and order are recomputed from remaining members.
- End: the host ends the game, which triggers the on-screen reveal (who brought what, plus unclaimed gifts). No PDF in v1.

**Identity, sessions and data protection**
- Hosts have accounts: argon2id password hash, email verification, emailed password reset, login rate limiting and lockout, and account deletion. Three active games per host.
- Players have no global accounts. A membership holds an encrypted email (authenticated encryption; key held only in the hosting environment), a separate keyed hash for lookup, display name, role, and draw position.
- Invite link carries a random token stored only as a hash; opening it shows a Continue button that creates the session. The link stays valid for the game's life and claims the seat on the first device; every additional device requires an emailed six-digit code (valid 10 minutes, 5 attempts, rate-limited, with a response that never reveals who is in a game). The host can rotate a player's link. Sessions use secure, httpOnly cookies lasting the game.
- Photos live in private storage and are served by short-lived signed URLs (about 15 minutes) to authenticated members of that game only. Wrapped-gift photos show to all players; who brought each gift is hidden from players until the reveal.
- Photos are resized and compressed on the device before upload (about 1600 px, JPEG or WebP), including phone formats such as HEIC.
- Emails never appear in application logs.
- Purge 7 days after the game ends: photos, player emails and lookup hashes, tokens, sessions, display names, rule versions and the event log. The host keeps a stub (name, date). Host accounts persist until deleted.
- A plain-language privacy notice, linked from every invite and the sign-in screen, states what is stored, how long, who can technically access it (the operator) with the operator's commitment not to read emails except to fix a problem, and the third-party services involved.

**Email**
- Sender is a verified domain. Every email carries "stop all emails for this game" and "remove me and delete my email now" links. The host confirms permission to invite via a checkbox.
- All email types are implemented, with per-type flags. Enabled in v1: invite with dashboard link, new-device sign-in codes, "it's your turn", and the next-working-morning reminder. Implemented but off: "your gift was stolen", "photo needed" (to helpers and host), undo correction, and game ended. A daily send budget prioritizes sign-in codes, then "your turn", then everything else, so that a flipped-on flag can never block a login. The host sees a count of emails sent today.
- Deferred: a three-hour re-nudge for pending photos, email threading, an invite drip queue (not needed at about 15 players).
- The reminder, the purge and a sweep of overdue turns ride on a single daily scheduled job. On the free plan its exact run time can vary within an hour, so nothing may depend on minute-level precision.

**Dashboard**
- Everyone sees the turn list, every gift's photo, label, alt text, opened state, holder and lock state. Dashboard state refreshes by polling every 15 to 30 seconds. The server is the only source of truth.