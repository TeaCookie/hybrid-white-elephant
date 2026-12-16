# Specification index

This folder is the canonical, task-oriented specification for Hybrid White Elephant v1. It replaces the former single-document specification in issue #2. Read this index first, then load only the documents relevant to the task.

## Navigation by task

| Working on... | Read |
|---|---|
| Product intent, constraints, stack | [Overview](overview.md), [Product and stack](architecture/product-and-stack.md) |
| Host account, game setup, rules | [Host stories](user-stories/host-and-game-setup.md), [Roles and permissions](architecture/roles-and-permissions.md), [Game lifecycle and rules](gameplay/lifecycle-and-rules.md) |
| Gift registration, participation, shuffle, joining | [Gift registration stories](user-stories/gift-registration.md), [Gift registration and participation decision](decisions/2026-12-08-gift-registration-participation.md), [Lifecycle and turn order](gameplay/lifecycle-and-rules.md), [Permissions](architecture/roles-and-permissions.md) |
| Player identity, invites, sessions, privacy | [Joining stories](user-stories/player-joining-and-sign-in.md), [Identity and data protection](architecture/identity-sessions-and-data-protection.md) |
| Dashboard and visibility | [Dashboard stories](user-stories/dashboard.md), [Dashboard requirements](product/dashboard.md), [Participation decision](decisions/2026-12-08-gift-registration-participation.md), [Pre-draw placeholders decision](decisions/2026-12-15-pre-draw-placeholders-and-visibility.md) |
| Picks, steals, locks, confirmation | [Taking-turn stories](user-stories/taking-a-turn.md), [Lifecycle and rules](gameplay/lifecycle-and-rules.md), [Game engine](architecture/game-engine.md) |
| Deadlines and missed turns | [Deadline stories](user-stories/deadlines.md), [Lifecycle and rules](gameplay/lifecycle-and-rules.md), [Game engine](architecture/game-engine.md) |
| Undo and host corrections | [Undo stories](user-stories/undo-and-corrections.md), [Game engine](architecture/game-engine.md) |
| Leaving and removal | [Leaving stories](user-stories/leaving-the-game.md), [Lifecycle and rules](gameplay/lifecycle-and-rules.md), [Participation decision](decisions/2026-12-08-gift-registration-participation.md) |
| Final swap, ending, purge | [Ending stories](user-stories/final-swap-ending-and-cleanup.md), [Lifecycle and rules](gameplay/lifecycle-and-rules.md), [Identity and data protection](architecture/identity-sessions-and-data-protection.md) |
| Email behavior | [Email requirements](product/email.md), [Joining stories](user-stories/player-joining-and-sign-in.md), [Deadline stories](user-stories/deadlines.md) |
| Tests and verification | [Testing decisions](quality/testing.md) |
| Scope questions or deferred work | [Out of scope](scope.md), [Further notes](notes.md) |

## Folder map

- `user-stories/`: user-facing requirements grouped by workflow.
- `architecture/`: technical shape, boundaries, roles, identity and engine constraints.
- `gameplay/`: game lifecycle and rule semantics.
- `product/`: product behavior for dashboard and email.
- `quality/`: test philosophy and verification seams.
- `decisions/`: accepted decisions that supersede earlier spec wording.

## Agent instructions

1. Start here. Do not load the entire `spec/` tree by default.
2. Select the task row above and read only the linked documents needed for the change.
3. Treat accepted decision records as authoritative when they conflict with older requirement text. In particular, the 2026-12-08 gift-registration decision supersedes the original gift-count override and separate draw-participation wording.
4. Preserve the original user-story identifiers (numbers) when referencing requirements.
5. If a task crosses domains, load the relevant documents from each domain rather than copying their contents into a new summary.
6. If a new decision changes behavior, add a dated decision record and update this index plus the affected domain documents with links. Do not silently rewrite history or leave conflicting guidance.
7. The former full specification was captured in issue #2. The issue now serves as the historical source and entry point; these files are the maintained, navigable spec.

## Authority and conflict handling

Priority order: accepted decision records, then the relevant domain specification, then the original v1 issue text for historical context. A decision record only supersedes the topics it explicitly addresses; unrelated original requirements remain in force.
