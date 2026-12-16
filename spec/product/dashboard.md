**Dashboard**
- Everyone sees the turn list, every gift's photo, label, alt text, opened state, holder and lock state. Dashboard state refreshes by polling every 15 to 30 seconds. The server is the only source of truth.

## Phased visibility

Visibility depends on whether the draw has run (see [Pre-draw placeholders and phased visibility](../decisions/2026-12-15-pre-draw-placeholders-and-visibility.md)):

- Before the draw, nobody outside the host and helpers sees a real gift photo. The waiting view shows one card per participating player — display name plus one placeholder per gift brought — coloured for a named viewer and greyed out in the invitation preview for a viewer who has not yet entered a display name. Even players with registered gifts see placeholders, so a recognisable wrapped gift cannot influence what anyone else buys or brings.
- Once the draw has run, placeholders give way to the real wrapped photos and the normal participant view. From then on, server-side authorization limits the in-play board to participants (plus the host, and helpers within their staff work); a named non-player gets no game state through any endpoint, not merely hidden UI elements. See also [Gift Registration Defines Game Participation](../decisions/2026-12-08-gift-registration-participation.md).