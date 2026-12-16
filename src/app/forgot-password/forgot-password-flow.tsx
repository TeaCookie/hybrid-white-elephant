"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { SentBanner, WarnBanner } from "@/ui/status";

/**
 * What went wrong, in words. Apart from an empty or malformed box, which this screen checks itself (the server
 * answers every well-formed address the same way, so it has no "wrong address" answer to show), these are the
 * server's answers from POST /api/auth/forgot-password, plus "offline" when it could not be reached and
 * "failed" for any other refusal.
 */
type Problem = "missing" | "invalid-email" | "offline" | "failed";

const MESSAGES: Record<Problem, { title: string; text: string }> = {
  missing: { title: "Enter your email", text: "Your email is needed to send a reset link." },
  "invalid-email": {
    title: "Check your email address",
    text: "That does not look like an email address. It should look like name@example.com.",
  },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again. Nothing was sent." },
  failed: { title: "We couldn't send the reset link", text: "Something went wrong on our side. Try again in a moment." },
};

const MESSAGE_ID = "forgot-password-msg";

/** The same shape the server accepts, so a malformed box is explained here instead of looking sent. */
function looksLikeEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/**
 * A host who has forgotten their password asks for a reset link by email. The confirmation is the same whether
 * or not the address has an account, so this screen never says which: it only ever says a link was sent if an
 * account exists for that address.
 */
export function ForgotPasswordFlow() {
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);

  const emailInvalid = problem === "invalid-email" || (problem === "missing" && email.trim() === "");

  // When the screen changes between the form and "check your email", the heading takes focus so it is read out.
  const shownOnce = useRef(false);
  useEffect(() => {
    if (shownOnce.current) heading.current?.focus();
    shownOnce.current = true;
  }, [sentTo]);

  // After a problem, focus goes to the box that needs fixing.
  useEffect(() => {
    if (emailInvalid) emailInput.current?.focus();
    // Only when a new problem is shown, not as the person types, so the value is left out on purpose.
  }, [problem]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const address = email.trim().toLowerCase();
    if (address === "") return setProblem("missing");
    if (!looksLikeEmail(address)) return setProblem("invalid-email");
    setSending(true);
    setProblem(null);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      // The server answers the same way for every well-formed address, account or not.
      if (response.ok) return setSentTo(address);
      setProblem("failed");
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
        Back to log in
      </Link>
      <Link className="we-btn we-btn-quiet" href="/signup">
        New host? Create an account
      </Link>
    </nav>
  );

  if (sentTo) {
    return (
      <PageShell>
        <Present eyebrow="Host" title="Check your email" headingRef={heading}>
          Your reset link is on its way.
        </Present>
        <SentBanner>
          If an account exists for {sentTo}, we sent it a reset link. Open it on any device within one hour to choose a new
          password.
        </SentBanner>
        <Card labelledBy="no-email-h">
          <div className="we-stack">
            <h2 id="no-email-h" className="we-title" style={{ fontSize: 22 }}>
              No email?
            </h2>
            <p style={{ margin: 0 }}>
              Check your spam folder. The link lasts one hour, and only the newest reset link works — asking again replaces
              the earlier one. If you remembered your password, you can log in instead.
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
      <Present eyebrow="Host" title="Forgot your password" headingRef={heading}>
        Enter the email for your host account and we&apos;ll send you a link to choose a new password.
      </Present>
      {message ? (
        <WarnBanner id={MESSAGE_ID} title={message.title}>
          {message.text}
        </WarnBanner>
      ) : null}
      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Forgot your password">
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
        <div className="we-form-foot">
          <Button type="submit" variant="primary" aria-disabled={sending}>
            {sending ? "Sending reset link…" : "Send reset link"}
          </Button>
        </div>
      </form>
      {links}
    </PageShell>
  );
}
