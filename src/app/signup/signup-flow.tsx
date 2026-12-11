"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { SentBanner, WarnBanner } from "@/ui/status";

/**
 * What went wrong, in words. Apart from an empty box, the server decides: these are its answers from
 * POST /api/auth/signup, plus "offline" when it could not be reached and "failed" for any other refusal.
 */
type Problem = "missing" | "invalid-email" | "password-too-short" | "password-too-long" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  missing: { title: "Enter your email and a password", text: "Both boxes are needed to create an account." },
  "invalid-email": {
    title: "Check your email address",
    text: "That does not look like an email address. It should look like name@example.com.",
  },
  "password-too-short": { title: "Choose a longer password", text: "Your password needs at least 8 characters." },
  "password-too-long": { title: "Choose a shorter password", text: "Your password can be at most 128 characters." },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again. Nothing was saved." },
  failed: { title: "Your account was not created", text: "Something went wrong on our side. Try again in a moment." },
};

const SERVER_PROBLEMS: Problem[] = ["invalid-email", "password-too-short", "password-too-long"];

const MESSAGE_ID = "signup-msg";

/**
 * A host creates an account with an email and password, then is told to open the link we emailed. The answer is the
 * same whether or not the address already has an account (the server emails that person instead), so this screen
 * never says which.
 */
export function SignupFlow() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  const emailInvalid = problem === "invalid-email" || (problem === "missing" && email.trim() === "");
  const passwordInvalid =
    problem === "password-too-short" || problem === "password-too-long" || (problem === "missing" && password === "");

  // When the screen changes between the form and "check your email", the heading takes focus so it is read out.
  const shownOnce = useRef(false);
  useEffect(() => {
    if (shownOnce.current) heading.current?.focus();
    shownOnce.current = true;
  }, [sentTo]);

  // After a problem, focus goes to the first box that needs fixing.
  useEffect(() => {
    if (emailInvalid) emailInput.current?.focus();
    else if (passwordInvalid) passwordInput.current?.focus();
    // Only when a new problem is shown, not as the person types, so the other values are left out on purpose.
  }, [problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    if (email.trim() === "" || password === "") return setProblem("missing");
    setSending(true);
    setProblem(null);
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (response.ok) {
        setPassword("");
        return setSentTo(email.trim().toLowerCase());
      }
      const { error } = await response.json().catch(() => ({ error: null }));
      setProblem(SERVER_PROBLEMS.includes(error) ? error : "failed");
    } catch {
      setProblem("offline");
    } finally {
      setSending(false);
    }
  }

  function startAgain() {
    setProblem(null);
    setSentTo(null);
  }

  const links = (
    <nav aria-label="Account help" className="we-links">
      <Link className="we-btn we-btn-quiet" href="/login">
        Already a host? Log in
      </Link>
      <Link className="we-btn we-btn-quiet" href="/privacy">
        What we store
      </Link>
    </nav>
  );

  if (sentTo) {
    return (
      <PageShell>
        <Present eyebrow="Host" title="Check your email" headingRef={heading}>
          One more step and your account is ready.
        </Present>
        <SentBanner>
          We sent a link to {sentTo}. Open it on any device within 24 hours to finish signing up.
        </SentBanner>
        <Card labelledBy="no-email-h">
          <div className="we-stack">
            <h2 id="no-email-h" className="we-title" style={{ fontSize: 22 }}>
              No email?
            </h2>
            <p style={{ margin: 0 }}>
              Check your spam folder. If you already have a host account, the email tells you how to log in instead.
            </p>
            <Button onClick={startAgain}>Use a different email</Button>
          </div>
        </Card>
        {links}
      </PageShell>
    );
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

  return (
    <PageShell>
      <Present eyebrow="Host" title="Sign up" headingRef={heading}>
        Create a host account to run games. Players only need their invite link.
      </Present>
      {message ? (
        <WarnBanner id={MESSAGE_ID} title={message.title}>
          {message.text}
        </WarnBanner>
      ) : null}
      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Create a host account">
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
            aria-describedby={describe(emailInvalid && MESSAGE_ID)}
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
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={passwordInvalid}
            aria-describedby={describe("password-help", passwordInvalid && MESSAGE_ID)}
          />
          <span id="password-help" className="we-help">
            At least 8 characters. A short sentence is easy to remember.
          </span>
        </div>
        <div className="we-form-foot">
          <Button type="submit" variant="primary" aria-disabled={sending}>
            {sending ? "Creating account…" : "Create account"}
          </Button>
        </div>
      </form>
      {links}
    </PageShell>
  );
}
