### The dashboard
52. As a player, I want to see the turn list with who is up now, so that I know when my turn is coming.
53. As a player, I want to see every gift's photo, label, alt text, whether it is opened, who holds it and whether it is locked, so that I can decide what to take.
54. As a player, I want the dashboard to refresh on its own every 15 to 30 seconds, so that I see current state without reloading.
55. As a player, I want a stale action rejected with the latest state shown, so that I never act on an outdated board.
56. As a player, I want the board readable on a phone, so that I can play from anywhere.

## Accepted decision

See [Pre-draw placeholders and phased visibility](../decisions/2026-12-15-pre-draw-placeholders-and-visibility.md). Before the draw, stories 52-53 are served by player cards (name plus a placeholder per gift brought, greyed out for a viewer who has not yet entered a display name) rather than real gift photos, for participants and non-participants alike; real photos and the full board arrive when the draw runs, and only participants (plus host and staff helpers) see the in-play game.