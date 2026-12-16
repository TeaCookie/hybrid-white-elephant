"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BlockedButton, Button } from "@/ui/buttons";
import { OkBanner, WarnBanner } from "@/ui/status";

/** The longest name the server accepts (see CreateGame in the engine); mirrored here so the form can say so up front. */
const MAX_NAME_LENGTH = 100;

type Problem = "name-required" | "name-too-long" | "too-many-active-games" | "email-not-verified" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  "name-required": { title: "Enter a name for your game", text: "The game needs a name, so people know which game they are joining." },
  "name-too-long": {
    title: "That name is too long",
    text: `Keep the name to ${MAX_NAME_LENGTH} characters or fewer, then try again.`,
  },
  "too-many-active-games": {
    title: "You already have three active games",
    text: "You can run up to three games at the same time. End one of your active games before starting another — a game that has finished no longer counts towards the three.",
  },
  "email-not-verified": {
    title: "Verify your email first",
    text: "Open the link we emailed you when you signed up, then create your game. If the link has expired, reset your password: that verifies your email too.",
  },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again." },
  failed: { title: "Something went wrong", text: "Something went wrong on our side. Try again in a moment." },
};

const MESSAGE_ID = "create-game-msg";

/**
 * The create-a-game form: a name, the three-active-games limit in plain words, and validation that says what is wrong.
 * At the limit the submit button is blocked (with its reason underneath) rather than hidden, and the server's own
 * 409 for the same limit — a game created elsewhere in the meantime — lands on the same message.
 */
export function CreateGameFlow({ activeCount, maxActiveGames }: { activeCount: number; maxActiveGames: number }) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [atLimit, setAtLimit] = useState(activeCount >= maxActiveGames);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const helpId = useId();

  const nameInvalid = problem === "name-required" || problem === "name-too-long";

  // After a name problem, focus goes back to the name box so it can be fixed straight away.
  useEffect(() => {
    if (nameInvalid) nameInput.current?.focus();
  }, [problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || done || atLimit) return;
    const trimmed = name.trim();
    if (trimmed === "") return setProblem("name-required");
    if (trimmed.length > MAX_NAME_LENGTH) return setProblem("name-too-long");
    setSending(true);
    setProblem(null);
    try {
      const response = await fetch("/api/games", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (response.ok) {
        setDone(true);
        // A full page load, so the games list is rendered fresh with the new game in it.
        window.location.assign("/games");
        return;
      }
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      const { error } = await response.json().catch(() => ({ error: null }));
      if (error === "name-required" || error === "name-too-long" || error === "email-not-verified") return setProblem(error);
      if (error === "too-many-active-games") {
        setAtLimit(true);
        return setProblem(error);
      }
      setProblem("failed");
    } catch {
      setProblem("offline");
    } finally {
      setSending(false);
    }
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;
  const usedText =
    activeCount === 0
      ? `You can have up to ${maxActiveGames} active games at once. A game counts as active until it ends, so you can start a second or third game alongside the first.`
      : activeCount >= maxActiveGames
        ? `You have ${activeCount} of ${maxActiveGames} active games used — the most you can run at the same time.`
        : `You have ${activeCount} of ${maxActiveGames} active games used. You can have up to ${maxActiveGames} at once; a game counts as active until it ends.`;

  let banner = null;
  if (done) banner = <OkBanner>Game created. Taking you to your games.</OkBanner>;
  else if (atLimit && problem !== "too-many-active-games")
    banner = (
      <WarnBanner id={MESSAGE_ID} title="You already have three active games">
        {MESSAGES["too-many-active-games"].text}
      </WarnBanner>
    );
  else if (message) banner = <WarnBanner id={MESSAGE_ID} title={message.title}>{message.text}</WarnBanner>;

  return (
    <>
      {banner}
      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Create a game">
        <div className="we-field">
          <label className="we-label" htmlFor="game-name">
            Name of your game
          </label>
          <input
            ref={nameInput}
            className="we-input"
            id="game-name"
            name="name"
            type="text"
            autoComplete="off"
            maxLength={MAX_NAME_LENGTH + 20}
            placeholder="Office exchange"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={nameInvalid}
            aria-describedby={describe(helpId, (nameInvalid || atLimit) && MESSAGE_ID)}
          />
          <p id={helpId} className="we-help" style={{ margin: 0 }}>
            {usedText} Keep the name to {MAX_NAME_LENGTH} characters or fewer.
          </p>
        </div>
        <div className="we-form-foot">
          {atLimit ? (
            <BlockedButton type="submit" why="You already have three active games. End one before creating another; the reason is in the message above.">
              Create game
            </BlockedButton>
          ) : (
            <Button type="submit" variant="primary" aria-disabled={sending || done}>
              {sending ? "Creating game…" : "Create game"}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
