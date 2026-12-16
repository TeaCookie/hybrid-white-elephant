"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { OkBanner, WarnBanner } from "@/ui/status";

/** Where the reset stands: choosing a password, done, or the link cannot be used. */
type Step = "form" | "changed" | "invalid";

/**
 * What went wrong while choosing, in words. Apart from an empty box or a confirmation that does not match, which
 * this screen checks itself, these are the server's answers from POST /api/auth/reset-password, plus "offline"
 * when it could not be reached and "failed" for any other refusal. A refused (400) link moves the screen to
 * "invalid" instead of showing one of these.
 */
type Problem = "missing" | "mismatch" | "password-too-short" | "password-too-long" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  missing: { title: "Enter a new password", text: "Both boxes are needed to change your password." },
  mismatch: { title: "Passwords don't match", text: "Enter the same new password in both boxes." },
  "password-too-short": { title: "Choose a longer password", text: "Your password needs at least 8 characters." },
  "password-too-long": { title: "Choose a shorter password", text: "Your password can be at most 128 characters." },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again. Your password was not changed." },
  failed: { title: "Your password was not changed", text: "Something went wrong on our side. Try again in a moment." },
};

const MESSAGE_ID = "reset-password-msg";

const TITLES: Record<Step, string> = {
  form: "Reset your password",
  changed: "Password changed",
  invalid: "Link not valid",
};

/**
 * Where the link in the reset email lands. The host chooses a new password twice, so a typo cannot lock them out
 * of the account they are recovering. The server checks the password's length before it uses the one-time link,
 * so a rejected password leaves the link working; a used, expired or made-up link all get the same answer (400)
 * and share one message.
 */
export function ResetPasswordFlow({ token }: { token: string }) {
  const [step, setStep] = useState<Step>(token ? "form" : "invalid");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, setSending] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);

  const passwordInvalid =
    problem === "password-too-short" ||
    problem === "password-too-long" ||
    (problem === "missing" && password === "");
  const confirmInvalid = problem === "mismatch" || (problem === "missing" && confirm === "");

  // Once the answer is in (or a missing link is shown), the heading takes focus so the new state is read out.
  useEffect(() => {
    if (step !== "form") heading.current?.focus();
  }, [step]);

  // After a problem, focus goes to the first box that needs fixing.
  useEffect(() => {
    if (passwordInvalid) passwordInput.current?.focus();
    else if (confirmInvalid) confirmInput.current?.focus();
    // Only when a new problem is shown, not as the person types, so the other values are left out on purpose.
  }, [problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || step !== "form") return;
    if (password === "" || confirm === "") return setProblem("missing");
    if (password.length < 8) return setProblem("password-too-short");
    if (password.length > 128) return setProblem("password-too-long");
    if (password !== confirm) return setProblem("mismatch");
    setSending(true);
    setProblem(null);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      if (response.ok) {
        setPassword("");
        setConfirm("");
        return setStep("changed");
      }
      if (response.status === 400) {
        setPassword("");
        setConfirm("");
        return setStep("invalid");
      }
      const { error } = await response.json().catch(() => ({ error: null }));
      if (error === "password-too-short" || error === "password-too-long") return setProblem(error);
      setProblem("failed");
    } catch {
      setProblem("offline");
    } finally {
      setSending(false);
    }
  }

  const links = (
    <nav aria-label="Account help" className="we-links">
      <Link className="we-btn we-btn-quiet" href="/login">
        Back to log in
      </Link>
      <Link className="we-btn we-btn-quiet" href="/forgot-password">
        Request a new reset link
      </Link>
    </nav>
  );

  if (step === "changed") {
    return (
      <PageShell>
        <Present eyebrow="Host" title={TITLES[step]} headingRef={heading}>
          You can log in with your new password.
        </Present>
        <OkBanner>Your password has been changed. Log in with your new password.</OkBanner>
        <LinkButton href="/login" variant="primary">
          Log in
        </LinkButton>
      </PageShell>
    );
  }

  if (step === "invalid") {
    return (
      <PageShell>
        <Present eyebrow="Host" title={TITLES[step]} headingRef={heading} />
        <WarnBanner title="This link doesn't work">
          It may have been used already, be more than one hour old, or be cut short by your email app.
        </WarnBanner>
        <Card labelledBy="what-now-h">
          <div className="we-stack">
            <h2 id="what-now-h" className="we-title" style={{ fontSize: 22 }}>
              What to do
            </h2>
            <p style={{ margin: 0 }}>
              Ask for a new reset link and open the newest email we send you. If you already changed your password, log in
              with it instead.
            </p>
            <LinkButton href="/forgot-password" variant="primary">
              Request a new reset link
            </LinkButton>
            <LinkButton href="/login">Log in</LinkButton>
          </div>
        </Card>
      </PageShell>
    );
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

  return (
    <PageShell>
      <Present eyebrow="Host" title={TITLES[step]} headingRef={heading}>
        Choose a new password for your host account. The link works for one hour.
      </Present>
      {message ? (
        <WarnBanner id={MESSAGE_ID} title={message.title}>
          {message.text}
        </WarnBanner>
      ) : null}
      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Reset your password">
        <div className="we-field">
          <label className="we-label" htmlFor="password">
            New password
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
        <div className="we-field">
          <label className="we-label" htmlFor="confirm-password">
            Confirm new password
          </label>
          <input
            ref={confirmInput}
            className="we-input"
            id="confirm-password"
            name="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            aria-invalid={confirmInvalid}
            aria-describedby={describe(confirmInvalid && MESSAGE_ID)}
          />
        </div>
        <div className="we-form-foot">
          <Button type="submit" variant="primary" aria-disabled={sending}>
            {sending ? "Resetting password…" : "Reset password"}
          </Button>
        </div>
      </form>
      {links}
    </PageShell>
  );
}
