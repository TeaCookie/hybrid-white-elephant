# Decision: Pre-Draw Gift Placeholders and Phased Visibility

**Project:** Hybrid White Elephant
**Status:** Accepted product decision
**Date:** 2026-12-15

## Context

The [2026-12-08 gift-registration decision](2026-12-08-gift-registration-participation.md) limits a member who has not yet participated to seeing only the game name and current participating players' names. Two problems surfaced in review:

1. That waiting view is just two counts, which gives a joining player nothing to look at.
2. Wrapped-gift photos are visible to players before the draw. A recognisable gift (an obviously guitar-shaped box) can influence what other people then buy or bring, even though the photo is not supposed to matter until picking starts.

## Decision

Visibility is phased by whether the draw has run — the moment the game actually starts.

### Before the draw

- No real gift photos are shown to non-staff viewers. The host and helpers still see wrapped photos in the staff registration views, because they photograph and register the gathered presents in batches.
- Instead, the waiting view shows one card per participating player: their display name and one placeholder per gift they have brought. How many gifts each player brought is visible; what any gift is remains hidden.
- A viewer who has not yet entered a display name (the invitation preview) sees the same cards with greyed-out placeholders, and nothing else of the game: no real photos, turn state, holders or email addresses.
- A named person sees coloured placeholders. This includes players whose gifts are registered — they too see placeholders, not photos, until the draw runs.

### Once the draw has run

- Placeholders are replaced by the real wrapped-gift photos for players, and the normal participant dashboard applies: turn list, holders, opened state and locks.
- From this point the 2026-12-08 participation rule applies in full: a named person who is not a player does not see the in-play board. The host sees everything, and appointed helpers keep their staff access (registration, confirming picks, undo status, unclaimed gifts) whether or not they are playing.
- A removed or departed seat has no access at any point.

## What this supersedes

Only the visibility wording of the 2026-12-08 decision, and only for the pre-draw phase. Participation itself is unchanged: registering a first gift still makes someone a player, with one turn however many gifts they bring. The "seeing nothing" rule for an invitation is likewise narrowed to the invitation preview described above; everywhere else an invitation remains invisible and cannot be listed, tagged, drawn, appointed or renamed.

## Consequences

- The dashboard needs distinct pre-draw and in-play views, and the invitation preview expands beyond the game name to the greyed-out player cards.
- The waiting screen (issue #52) shows player cards rather than counts, and the dashboard (issue #53) swaps placeholders for photos when the draw runs.
- Staff photo views are unaffected: helpers batch-photograph wrapped gifts at registration all along, and the confirming helper or host photographs each gift when it is opened. A placeholder confirmation can be completed later by host or helper supplying the opened photo; the player whose pick it is never supplies it.
