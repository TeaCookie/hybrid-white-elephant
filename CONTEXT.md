# Hybrid White Elephant

A web app for running a white elephant gift exchange across a team that is never all in the office on the same day. The game can play out over several days, each player acting when it is their turn. The physical gifts stay in one office; the app is the source of truth for who holds what.

## Language

**Invitation**:
An email address and a personal link the host has sent, before its holder has entered a name. It is not someone in the game: it is never listed to players or in any roster, cannot be tagged with a gift, drawn, appointed a helper or renamed by the host, and sees only the game's name and, before the draw, player cards with greyed-out gift placeholders — never real photos or game state. The host sees pending invitations apart from the people, by address. It becomes a **Person** only when its holder enters a name themselves.
_Avoid_: Unnamed member, pending player, invisible player

**Person**:
Someone in a game: a seat with a name that has not left or been removed. Has no account: their identity is their seat in one game, reached through a personal link. Everyone listed anywhere, offered when tagging who brought a gift, or counted is a person. A person may be a **Player**, a **Helper**, both or neither.
_Avoid_: User, participant, member (an invitation is a member row too, but not a person)

**Host**:
The supervisor-level person who creates and runs a game. Has an account (email and password). Is a **Person** in their own game from the moment it exists, through a seat that is theirs alone. Never a **Helper**, because host powers already include a helper's. A **Player** only once a gift is registered for them, like anyone else.
_Avoid_: Admin, organizer, owner

**Helper**:
A **Person** other than the **Host** whom the host appoints to do the physical work: photograph gifts, open picked gifts, confirm them, and undo recent mistakes. May or may not be a **Player**; a player can be a helper and stays a player. Nobody confirms their own turn. An **Invitation** cannot be a helper.
_Avoid_: Moderator, assistant

**Player**:
A **Person** with a gift in the game, or already in the **Turn order**. Never stored: it follows from the gifts, so registering someone's first gift makes them a player, and a player gets one turn however many gifts they bring. After the draw that first gift also puts them at the end of the **Turn order**, in the same step. The host is a player on the same terms as anyone else.
_Avoid_: User, participant, member (when the person is taking turns)

**Gift**:
One physical wrapped present, registered with a photo, an automatic label such as "Gift 7", and a hidden note of which player brought it. A gift is either unopened or opened.
_Avoid_: Present, item, prize

**Pending pick**:
A player's choice of an unopened gift, held until a helper or the host opens it, photographs it and confirms. The player's turn clock does not run while a pick is pending, because the next player may want to steal that exact gift.
_Avoid_: Reservation, claim

**Steal**:
Taking an opened, unlocked gift from the player who holds it. It completes immediately, and the player stolen from acts next, after which the order resumes.
_Avoid_: Swap, trade, take

**Free pick**:
Taking an opened gift that nobody holds, on your turn. A gift is left that way by an undone open, by the **Host** setting its holder to nobody, or by its holder going out of the game. It is not a **Steal**: it counts nothing, no steal rule or **Lock** applies, and the next turn starts at once.
_Avoid_: Steal (nothing is taken from anyone)

**Undo**:
Taking back the most recent step, one at a time, last first. A step is a pick, an open, a **Steal**, a **Free pick**, a **Push**, a **Final swap** or passing one up, or one of the **Host**'s own changes (a move of the **Turn order** or a **Direct edit**). A **Helper** can go back only as far as the start of today's working hours and cannot undo the host's own changes, so one of those is as far back as a helper can go; the host has no limit. A gift that has been unwrapped stays revealed however far back the host goes. Undoing an open leaves the gift revealed and unowned, and whoever's turn comes back gets a full, fresh **Deadline**. The log is never rewritten: an undo is a new entry.
_Avoid_: Rollback, revert, delete

**Direct edit**:
A change the host makes straight to the game without playing it: who holds a gift, a gift's **Lock**, whose turn it is, adding a player after the draw, and removing one at any point. Each is a step the host can undo (one made before the draw, only until the draw); a helper cannot. A player removed after the draw keeps their **Draw position**, and the gift they held returns to the pool as a **Free pick**.
_Avoid_: Override, fix

**Leaving**:
A member taking themselves out of the game. Their email is deleted at once, and no **Undo** brings them back. It differs from the **Host** removing a player, which keeps the email until the purge and can be undone. Either way the gift they brought is kept or becomes a **Withdrawn gift**.
_Avoid_: Quitting, unsubscribing (stopping emails keeps the seat)

**Withdrawn gift**:
A gift taken out of the game because the person who brought it went and it is not staying. Its holder gets an **Extra turn**. A **Pending pick** of it is not interrupted: the withdrawal happens once the pick is confirmed.
_Avoid_: Deleted gift, removed gift

**Extra turn**:
A turn owed to the holder of a **Withdrawn gift**. It comes right after the current turn is over, including any **Chain** it started, and before the rest of the **Turn order**.
_Avoid_: Bonus turn, replacement turn

**Chain**:
One regular turn and the **Steals** that follow from it, ending when someone opens a gift. The draw order then resumes after the player whose regular turn began it.

**Turn order**:
Who is up now and who is still to take a regular turn, next first. It starts as the draw order; a **Push** or the **Host** moving a turn changes it, and **Draw positions** stay as they were.
_Avoid_: Queue, line

**Deadline**:
The end of the work day, in the game's timezone, by which the player who is up must pick or steal: one working day after their turn starts counting, unless the **Rules** say otherwise. A turn begun outside working hours starts counting at the next working time.
_Avoid_: Timeout, expiry

**Push**:
Moving a player who missed their **Deadline** to the end of the **Turn order**.
_Avoid_: Skip

**Double miss**:
A missed **Deadline** by a player already pushed and still not having acted. The turn stays theirs and the **Host** is told, and may pick an unopened gift for them.
_Avoid_: Forfeit, strike

**Lock**:
The state a gift reaches when it has been stolen as many times as the steal limit allows; a locked gift can no longer be stolen or swapped.
_Avoid_: Freeze, protect

**Final swap**:
An optional last exchange offered to the first x% of players by original draw position, acting in reverse draw order, trading one-for-one with the holder of an unlocked gift. Both gifts must be unlocked. It does not affect steal counts or locks. Eligibility is worked out from the players still in the game.
_Avoid_: Last round, redo

**Unclaimed gift**:
A gift nobody holds once the regular turns are over. A **Helper** or the **Host** may open and photograph it before the game ends.
_Avoid_: Spare, leftover

**Reveal**:
What everyone sees once the **Host** has ended the game: who brought each gift, who has it, and the **Unclaimed gifts**. The **Host** can end the game once the regular turns are over, or when no gift is left to open or take (a draw with fewer gifts than players), whether or not every **Final swap** has been taken.
_Avoid_: Results, recap

**Draw position**:
A player's place in the original seeded random shuffle that sets the turn order. It is permanent, even if a player is later pushed to the end of the order, and it decides final-swap eligibility.
_Avoid_: Turn number, rank, seed (the seed is the shuffle's input, not a position)

**Rules**:
The house settings the host chooses for one game: steal limit, immediate steal-back, repeat-steal from the same person (twice in a row), maximum steals per chain, final-swap percentage, timezone, working days and hours, reminder time and deadline length (one working day unless set otherwise). The final-swap percentage is visible to everyone from the start. Locking a gift early is not a rule: the host can set any opened gift's lock directly at any time.
_Avoid_: Settings, config, options

**Rule version**:
One numbered snapshot of the **Rules**. The game starts at version 1 and every edit saves the next number. A version applies only to what happens after it; earlier actions are never re-read under new rules, and a host fixes any past effect by hand. The final-swap percentage is the one rule that cannot change once the last regular turn begins.
_Avoid_: Revision, rule set

**Active game**:
A game that has not ended. A host may have at most three at once; a second, separate game is allowed alongside the first.
_Avoid_: Open game, live game

## Relationships

- A **Host** creates a game and appoints zero or more **Helpers**, who are **Persons** other than the host; every **Person** has exactly one seat in exactly one game.
- An **Invitation** becomes a **Person** when its holder enters a name, and a **Player** when a gift is registered for them. Until the first, nothing in the game can refer to it.
- A game has one current **Rule version**; the **Host** alone edits the **Rules**, and each edit adds a new version going forward only.
- A **Gift** is brought by one **Player**, and that tag stays hidden from players until the reveal at the end.
- A **Pending pick** turns into a held **Gift** when a **Helper** or the **Host** confirms it; the person confirming is never the player whose turn it is.
- A **Steal** increases a **Gift**'s steal count; reaching the limit applies a **Lock**.
- An **Undo** never removes anything from the log; it adds an entry, and the board stops counting the step it took back.
- **Final swap** eligibility is computed from **Draw positions**, not from the current turn order.

## Flagged ambiguities

- "Seed" means the input to the draw's shuffle, shown for transparency; it is not a **Draw position**.
- A "pushed" player moves to the end of the *turn order* but keeps their original **Draw position**.
