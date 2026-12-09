## Problem Statement

A team that works in a hybrid pattern wants to play a white elephant gift exchange, but the people are never all in the office on the same day. A single in-person session doesn't work: some players are out, and the game may need to play out over several days, with each player acting when it is their turn and whether or not they are in that day. Today there is no lightweight way to run this. Someone has to keep the turn order, remember who holds which gift, count steals, enforce locks, photograph gifts as they are opened, fix mistakes, and keep everyone informed. Existing tools either require every player to create an account, or can't represent the physical side (gifts are real objects in one office, opened and photographed by whoever is present).

The people involved are of three kinds. A **host** (a supervisor-level person who knows everyone's schedule) organizes the game. **Helpers** (trusted people the host appoints) do the physical work on days the host is out. **Players** just want to see the board, know when it's their turn, and make their pick from their phone.

## Solution

A mobile-first web app. The host creates an account, creates a game, sets the rules, and adds the players by email. Each player receives an invite whose link takes them straight into that game's dashboard. There are no player accounts or passwords: a player's identity is their seat in one game.

Before the game, the host and helpers photograph every wrapped gift and tag who brought it (hidden from players until the end). The host runs a seeded random draw to set the turn order. On a player's turn they pick an unopened gift or steal an opened, unlocked one in the app. An unopened pick stays pending until a helper (or the host) opens the gift, photographs it, and confirms, because the next player may want to steal that exact gift. The physical gift handover stays outside the app; the app is the source of truth for who holds what.

Turns run on a working-day clock. A player who doesn't act gets a reminder the next working morning and is then pushed to the end of the order automatically; if they miss again, the host is told and picks for them. The host can optionally let the first x% of players (by original draw position) make a final swap at the end. Helpers can undo recent mistakes; the host can edit anything. Everything is recorded in an append-only event log. Player email addresses are encrypted and, with all photos and game data, are deleted 7 days after the game ends.

## Solution

A mobile-first web app. The host creates an account, creates a game, sets the rules, and adds the players by email. Each player receives an invite whose link takes them straight into that game's dashboard. There are no player accounts or passwords: a player's identity is their seat in one game.

Before the game, the host and helpers photograph every wrapped gift and tag who brought it (hidden from players until the end). The host runs a seeded random draw to set the turn order. On a player's turn they pick an unopened gift or steal an opened, unlocked one in the app. An unopened pick stays pending until a helper (or the host) opens the gift, photographs it, and confirms, because the next player may want to steal that exact gift. The physical gift handover stays outside the app; the app is the source of truth for who holds what.

Turns run on a working-day clock. A player who doesn't act gets a reminder the next working morning and is then pushed to the end of the order automatically; if they miss again, the host is told and picks for them. The host can optionally let the first x% of players (by original draw position) make a final swap at the end. Helpers can undo recent mistakes; the host can edit anything. Everything is recorded in an append-only event log. Player email addresses are encrypted and, with all photos and game data, are deleted 7 days after the game ends.