"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { GiftIcon, LockIcon, WarningIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { WarnBanner } from "@/ui/status";

/**
 * What went wrong, in words. Apart from an empty box, the server decides: these are its answers from
 * DELETE /api/account, plus "offline" when it could not be reached and "failed" for any other refusal.
 */
type Problem = "missing" | "invalid-credentials" | "signed-out" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  missing: {
    title: "Enter your password",
    text: "Enter your current password to confirm that you want to delete your account.",
  },
  "invalid-credentials": {
    title: "That password doesn't match",
    text: "Your account was not deleted. Enter your current password and try again.",
  },
  "signed-out": {
    title: "You're signed out",
    text: "Your account was not deleted. Log in again, then come back to this screen.",
  },
  offline: {
    title: "We couldn't reach the server",
    text: "Your account was not deleted. Check your connection and try again.",
  },
  failed: {
    title: "Your account was not deleted",
    text: "Something went wrong on our side. Try again in a moment.",
  },
};

const MESSAGE_ID = "delete-account-msg";
const PASSWORD_HELP_ID = "delete-account-password-help";

/** Exactly what deletion removes, in words a host can check before confirming. */
function WhatWillBeDeleted({ email }: { email: string }) {
  return (
    <Card labelledBy="what-will-be-deleted">
      <div className="we-stack" style={{ gap: 10 }}>
        <h2 id="what-will-be-deleted" className="we-title" style={{ fontSize: 22, color: "var(--b900)" }}>
          What will be deleted
        </h2>
        <ul role="list" className="we-facts">
          <li>
            <LockIcon />
            <span>
              Your host account for {email}. You will be signed out, and you cannot log in with it again.
            </span>
          </li>
          <li>
            <GiftIcon />
            <span>
              All your games, and everything in them: every Gift and its photo, every Player, Helper and
              Invitation, and each game&apos;s history.
            </span>
          </li>
          <li>
            <WarningIcon />
            <span>This cannot be undone. Nothing from these games is kept.</span>
          </li>
        </ul>
      </div>
    </Card>
  );
}

/**
 * A host deletes their own account and all their games. Nothing happens until they open the confirmation,
 * read again exactly what will go, and enter their current password; the server checks that password
 * before anything is deleted.
 */
export function DeleteAccountFlow({ email }: { email: string }) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const keepButton = useRef<HTMLButtonElement>(null);
  const openerButton = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  const passwordInput = useRef<HTMLInputElement>(null);

  const passwordInvalid = problem === "missing" || problem === "invalid-credentials";

  // Opening the question puts focus on the safe answer; closing it returns focus to the button that opened it.
  useEffect(() => {
    if (asking) keepButton.current?.focus();
    else if (wasAsking.current) openerButton.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  // After a problem, focus goes to the password box that needs fixing.
  useEffect(() => {
    if (passwordInvalid) passwordInput.current?.focus();
    // Only when a new problem is shown, not as the person types, so the password value is left out on purpose.
  }, [problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleting) return;
    if (password === "") return setProblem("missing");
    setDeleting(true);
    setProblem(null);
    try {
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (response.ok) {
        setPassword("");
        // A full page load, so nothing the host could see stays on screen or in the router's cache:
        // the login screen says the account is deleted and they are signed out.
        window.location.assign("/login?account-deleted");
        return;
      }
      const { error } = await response.json().catch(() => ({ error: null }));
      if (error === "invalid-credentials") {
        setPassword("");
        setProblem("invalid-credentials");
      } else if (error === "not-signed-in") {
        setProblem("signed-out");
      } else {
        setProblem("failed");
      }
    } catch {
      setProblem("offline");
    } finally {
      setDeleting(false);
    }
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount email={email} />}>
      <Present eyebrow="Host account" title="Delete your account">
        Deleting is permanent. Read what will go before you confirm.
      </Present>

      <WhatWillBeDeleted email={email} />

      {message ? (
        <WarnBanner id={MESSAGE_ID} title={message.title}>
          {message.text}
        </WarnBanner>
      ) : null}

      {problem === "signed-out" ? (
        <LinkButton href="/login" variant="primary">
          Log in
        </LinkButton>
      ) : asking ? (
        <Card className="we-confirm" labelledBy="confirm-title">
          <form className="we-stack" onSubmit={onSubmit} noValidate aria-label="Confirm deleting your account">
            <h2 id="confirm-title" className="we-title" style={{ fontSize: 22, color: "var(--b900)" }}>
              Delete your account for good?
            </h2>
            <p className="we-muted" style={{ margin: 0, fontSize: 14 }}>
              Your host account for {email} and all your games, and everything in them, will be deleted. You
              will be signed out and cannot log in again. This cannot be undone.
            </p>
            <div className="we-field">
              <label className="we-label" htmlFor="password">
                Password
              </label>
              <input
                ref={passwordInput}
                className="we-input"
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={passwordInvalid}
                aria-describedby={describe(PASSWORD_HELP_ID, passwordInvalid && MESSAGE_ID)}
              />
              <span id={PASSWORD_HELP_ID} className="we-help">
                Enter your current password to confirm deletion.
              </span>
            </div>
            <div className="we-confirm-actions">
              <Button
                ref={keepButton}
                aria-disabled={deleting}
                onClick={() => {
                  if (deleting) return;
                  setProblem(null);
                  setPassword("");
                  setAsking(false);
                }}
              >
                Keep my account
              </Button>
              <Button type="submit" variant="primary" aria-disabled={deleting}>
                {deleting ? "Deleting…" : "Yes, delete my account"}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <div className="we-stack">
          <Button
            ref={openerButton}
            style={{ alignSelf: "flex-start" }}
            onClick={() => {
              setProblem(null);
              setAsking(true);
            }}
          >
            Delete my account
          </Button>
          <LinkButton href="/games">Back to your games</LinkButton>
        </div>
      )}
    </PageShell>
  );
}
