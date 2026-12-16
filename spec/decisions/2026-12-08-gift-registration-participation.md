# Decision: Gift Registration Defines Game Participation

**Project:** Hybrid White Elephant  
**Status:** Accepted product decision  
**Date:** 2026-12-08

## Context

The original v1 specification used separate concepts for game membership and draw participation. The accepted product decision is that contributing a registered gift establishes participation. This record is authoritative for that transition and the consequences below.

## Decision

### Gift registration establishes participation

A member becomes a player when at least one gift is registered on their behalf. Before registering a gift, a member is not participating. A member with one or more registered gifts is participating. Separate game-participation and draw-participation flags are unnecessary and should be removed. Participation is derived from registered gift contributions rather than maintained as separate, potentially inconsistent state. Gift registration continues through the existing host/helper workflow, with each gift associated with the member who brought it.

### Multiple gifts do not grant multiple turns

A player may contribute more than one gift. Every registered gift is added to the shared gift pool, but a player receives only one place in the turn sequence regardless of contribution count. Additional gifts do not create additional turns, turn-order entries, or opportunities to act. Before the turn sequence is established, the gift pool must contain at least as many gifts as there are participating players. There is no host override for a short gift pool.

The number of gifts a player contributes and the number of turns they receive are separate concepts.

### Joining before the turn sequence is established

A member who registers a gift before the randomized turn sequence is established becomes a player immediately, is included exactly once in the randomized turn sequence, and has their contribution included in the gift pool.

### Joining after the turn sequence is established

A member who registers their first gift after the sequence is established becomes a player immediately and is appended to the end of the remaining turn queue. They do not receive an earlier position in the established sequence and must not have access to game-state information from before they joined.

Additional gifts from an existing participant only expand the gift pool. They do not change that participant's position or add another turn. New participants cannot join after the regular turn sequence has finished.

### Visibility is tied to participation

A member who has not registered a gift must not inspect game state. Before participating, they may see only the game name and names of current participating players. They must not see the gift pool, gift descriptions or photos, holders, opened state, turn sequence, current or upcoming turns, steal history or counts, lock status, or other information revealing game state or progress.

After registering their first gift, they gain the normal participant game view. Enforce this through server-side authorization and data-access rules. Hiding information in the frontend alone is insufficient; every endpoint exposing game state must apply the participation check.

### Leaving and removal behavior remains unchanged

Joining and leaving otherwise follow the same rules that currently apply to players in the draw. This decision introduces no new departure or removal policy. Preserve existing behavior for a participant leaving, being removed, or having their place in the remaining sequence handled.

The change is how someone becomes a participant: registering a first gift, rather than setting a separate participation flag or explicitly adding them to the draw.

## Addendum: people, invitations and helpers (2026-12-14)

The same principle is applied to membership. A seat is only a **person** in the game once its holder has entered a name; until then it is an **invitation**, which is never shown, drawn, tagged with a gift, appointed a helper or renamed by the host. `members.plays` has been removed, and the short-gift override can no longer be used through the draw endpoint, since everyone drawn has a gift. The host is a person from the start and never a helper; a player may be a helper. A first gift registered after the draw appends the new player to the turn queue as part of registering the gift (an unundoable `PlayerAdded` marked `viaGift`), whoever registers it, and is refused once the regular turns are over.

## Terminology

Move away from presenting **Draw** as the central game concept:

- **Shuffle**: the action that randomizes the initial order.
- **Turn Order**: the resulting sequence of participants.

These are suggested product terms; implementation naming can be chosen separately.

## Implementation implications

| Existing concept | Direction |
|---|---|
| `members.plays` | Remove; derive participation from registered gifts. |
| `draw.order` | Consider renaming to a turn-order or sequence concept. |
| `waiting` | Preserve the remaining turn queue and its existing semantics. |
| `AddPlayer` | Fold into first-gift registration where appropriate. |
| `PlayerAdded` | Replace or adapt to represent becoming a participant through gift registration. |
| `broughtBy` | Retain the association between each gift and its contributing member. |
| `removedPlayers` / departure state | Preserve existing joining and leaving behavior. |
| Short-gift override | Remove; require at least one gift per participant before establishing the initial sequence. |

Ensure each participant appears in the turn sequence at most once; additional gifts never add turns; invitation or membership alone grants no participant access; first-gift registration and late-join queue updates are atomic; and gift registration, removal, and departure preserve consistent participation and turn-order state.

## Consequences

Benefits: one clear definition of participation, no inconsistent `plays` flag, multiple gifts without extra turns, no pre-join information advantage, and clearer separation of membership, participation, and turn order.

Trade-offs: first-gift registration becomes a meaningful state transition; server authorization and dashboard access must distinguish non-participating members from players; flows relying on `plays` must change; and gift removal and departure must preserve gift-pool requirements.

## Core rule

**Registering a first gift makes someone a player. Players can contribute multiple gifts, but receive only one turn. Participation grants access to the game state, and the established turn order is not rearranged when someone joins late.**


## Where this decision is applied

Use this decision record as the source of truth when implementing or reviewing the following areas. The linked documents retain the relevant original requirements and point back here for the accepted interpretation.

| Concern | Domain document | Apply this decision to |
|---|---|---|
| Gift contribution and participant creation | [Gift registration stories](../user-stories/gift-registration.md) | First-gift transition, multiple gifts, gift-pool minimum, shuffle eligibility. |
| Lifecycle and turn queue | [Lifecycle and rules](../gameplay/lifecycle-and-rules.md) | Pre-shuffle inclusion, late-join append behavior, one queue entry per player. |
| Membership and permissions | [Roles and permissions](../architecture/roles-and-permissions.md) | Distinguish membership/role from player participation. |
| Game-state visibility | [Dashboard requirements](../product/dashboard.md) | Participant-only view and server-side authorization on every state endpoint. |
| Departure and removal | [Leaving stories](../user-stories/leaving-the-game.md) | Preserve existing departure behavior; this decision changes entry into participation, not off-boarding. |

When one of these documents appears to conflict with this decision, follow this decision for the topics it explicitly covers. Do not treat it as changing unrelated game rules or existing departure semantics.
