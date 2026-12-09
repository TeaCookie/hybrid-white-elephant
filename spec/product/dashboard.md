**Dashboard**
- Everyone sees the turn list, every gift's photo, label, alt text, opened state, holder and lock state. Dashboard state refreshes by polling every 15 to 30 seconds. The server is the only source of truth.

## Participation-based visibility

The dashboard's normal participant view is available only after the member has registered their first gift. Before that, a member may see only the game name and current participating players' names. Server-side authorization must prevent access to all other game state through every endpoint, not merely hide UI elements. See [Gift Registration Defines Game Participation](../decisions/2026-12-08-gift-registration-participation.md).