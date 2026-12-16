"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { LockIcon } from "@/ui/icons";
import { PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { OkBanner, WarnBanner } from "@/ui/status";

/**
 * What went wrong, in words. Apart from an empty box, the server decides: these are its answers from
 * POST /api/auth/login, plus "offline" when it could not be reached and "failed" for any other refusal.
 * A wrong password and an address with no account get the same answer, so this screen never says which.
 */
type Problem = "missing" | "invalid-credentials" | "email-not-verified" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  missing: { title: "Enter your email and password", text: "Both boxes are needed to log in." },
  "invalid-credentials": {
    title: "We couldn't log you in",
    text: "That email and password do not match an account we can open. Check them and try again.",
  },
  "email-not-verified": {
    title: "Verify your email first",
    text: "Open the link we emailed you when you signed up, then log in. If the link has expired, reset your password: that verifies your email too.",
  },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again." },
  failed: { title: "Something went wrong", text: "Something went wrong on our side. Try again in a moment." },
};

const MESSAGE_ID = "login-msg";
const RESET_PATH = "/forgot-password";

/** When the server says the pause ends (its Retry-After header, in seconds), or null when it did not say. */
function lockedUntil(response: Response): Date | null {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? new Date(Date.now() + seconds * 1000) : null;
}

function lockMessage(until: Date | null, now: Date): string {
  if (!until) return "Logging in is paused for a while. Try again later, or reset your password to log in now.";
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  const time = until.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `Logging in is paused for ${minutes === 1 ? "1 minute" : `${minutes} minutes`}. Try again at ${time}, or reset your password to log in now.`;
}

/**
 * A host logs in with their email and password and lands on their games. Too many wrong attempts pause logging in for
 * a while; the screen says until when, and offers a password reset instead.
 */
export function LoginFlow({ loggedOut, accountDeleted }: { loggedOut: boolean; accountDeleted?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  /**
   * When the server has paused logging in for an account: which address, when the pause ends (if it said), and when we
   * were told. The pause is the server's, per account, so it only holds while that address is in the box.
   */
  const [lock, setLock] = useState<{ email: string; until: Date | null; at: Date } | null>(null);
  const locked = lock && lock.email === email.trim().toLowerCase() ? lock : null;
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  const emailInvalid = problem === "invalid-credentials" || (problem === "missing" && email.trim() === "");
  const passwordInvalid = problem === "invalid-credentials" || (problem === "missing" && password === "");

  // After a problem, focus goes to the first box that needs fixing.
  useEffect(() => {
    if (emailInvalid) emailInput.current?.focus();
    else if (passwordInvalid) passwordInput.current?.focus();
    // Only when a new problem is shown, not as the person types, so the other values are left out on purpose.
  }, [problem]);

  // The pause ends by itself: the form works again once the server's lock is over.
  useEffect(() => {
    if (!lock?.until) return;
    const timer = setTimeout(() => setLock(null), Math.max(0, lock.until.getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [lock]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || done || locked) return;
    if (email.trim() === "" || password === "") return setProblem("missing");
    setSending(true);
    setProblem(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (response.ok) {
        setDone(true);
        // A full page load, so the games screen is rendered fresh with the new session.
        window.location.assign("/games");
        return;
      }
      if (response.status === 429) {
        setPassword("");
        return setLock({ email: email.trim().toLowerCase(), until: lockedUntil(response), at: new Date() });
      }
      const { error } = await response.json().catch(() => ({ error: null }));
      if (error === "invalid-credentials" || error === "email-not-verified") return setProblem(error);
      setProblem("failed");
    } catch {
      setProblem("offline");
    } finally {
      setSending(false);
    }
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

  let banner = null;
  if (done) banner = <OkBanner>You're logged in. Taking you to your games.</OkBanner>;
  else if (locked) {
    banner = (
      <WarnBanner id={MESSAGE_ID} title="Too many attempts" icon={<LockIcon />}>
        {lockMessage(locked.until, locked.at)}
      </WarnBanner>
    );
  } else if (message) {
    banner = (
      <WarnBanner id={MESSAGE_ID} title={message.title}>
        {message.text}
      </WarnBanner>
    );
  } else if (accountDeleted)
    banner = (
      <OkBanner>
        Your account has been deleted. You're signed out and cannot log in with it. Your games were deleted too.
      </OkBanner>
    );
  else if (loggedOut) banner = <OkBanner>You're logged out. Your games are safe and waiting for you.</OkBanner>;

  return (
    <PageShell>
      <Present eyebrow="Host" title="Log in">
        Players don't log in. They use their invite link.
      </Present>
      {banner}
      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Log in as a host">
        <div className="we-field">
          <label className="we-label" htmlFor="email">
            Email
          </label>
          <input
            ref={emailInput}
            className="we-input"
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={emailInvalid}
            aria-describedby={describe((emailInvalid || !!locked) && MESSAGE_ID)}
          />
        </div>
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
            aria-describedby={describe((passwordInvalid || !!locked) && MESSAGE_ID)}
          />
        </div>
        <div className="we-form-foot">
          {locked ? (
            // A submit button, so pressing it does no more than Enter in a box: the form ignores both while paused.
            <BlockedButton type="submit" why="Logging in is paused. The reason is in the message above.">
              Log in
            </BlockedButton>
          ) : (
            <Button type="submit" variant="primary" aria-disabled={sending || done}>
              {sending ? "Logging in…" : "Log in"}
            </Button>
          )}
        </div>
      </form>
      {locked ? (
        <LinkButton href={RESET_PATH}>Reset your password</LinkButton>
      ) : null}
      <nav aria-label="Account help" className="we-links">
        {locked ? null : (
          <Link className="we-btn we-btn-quiet" href={RESET_PATH}>
            Forgot your password?
          </Link>
        )}
        <Link className="we-btn we-btn-quiet" href="/signup">
          New host? Create an account
        </Link>
        <Link className="we-btn we-btn-quiet" href="/privacy">
          What we store
        </Link>
      </nav>
    </PageShell>
  );
}
