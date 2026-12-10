"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LinkButton } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { OkBanner, WarnBanner, Working } from "@/ui/status";

/** Where the check of the link stands. "offline": the server was not reached. "failed": it answered with an error. */
type Step = "checking" | "verified" | "invalid" | "offline" | "failed";

const STEPS: Record<Step, { title: string; body: ReactNode }> = {
  checking: { title: "Verifying your email", body: <Working>Checking your link…</Working> },
  verified: {
    title: "You're verified",
    body: (
      <>
        <OkBanner>Your email is verified. Your host account is ready.</OkBanner>
        <LinkButton href="/login" variant="primary">
          Log in
        </LinkButton>
      </>
    ),
  },
  invalid: {
    title: "Link not valid",
    body: (
      <>
        <WarnBanner title="This link doesn't work">
          It may have been used already, be more than 24 hours old, or be cut short by your email app.
        </WarnBanner>
        <Card labelledBy="what-now-h">
          <div className="we-stack">
            <h2 id="what-now-h" className="we-title" style={{ fontSize: 22 }}>
              What to do
            </h2>
            <p style={{ margin: 0 }}>
              If you already opened this link once, your email is verified and you can log in. Otherwise, sign up again to get a
              fresh link.
            </p>
            <LinkButton href="/login" variant="primary">
              Log in
            </LinkButton>
            <LinkButton href="/signup">Sign up again</LinkButton>
          </div>
        </Card>
      </>
    ),
  },
  offline: {
    title: "Verifying your email",
    body: (
      <WarnBanner title="We couldn't reach the server">
        Check your connection, then open the link from your email again.
      </WarnBanner>
    ),
  },
  failed: {
    title: "Verifying your email",
    body: (
      <WarnBanner title="We couldn't check your link">
        Something went wrong on our side. Open the link from your email again in a moment.
      </WarnBanner>
    ),
  },
};

/**
 * Where the link in the signup email lands. The token is sent from the browser after the page loads, not when the link is
 * fetched, so an email scanner that only fetches links cannot use it up. The server says only whether it worked: a used,
 * expired and made-up link all get the same answer (400), so they share one message.
 */
export function VerifyEmail({ token }: { token: string }) {
  const [step, setStep] = useState<Step>(token ? "checking" : "invalid");
  const heading = useRef<HTMLHeadingElement>(null);
  // A link can be used once, so the token is posted once, even when React runs this effect twice in development.
  const tokenPosted = useRef(false);

  useEffect(() => {
    if (!token || tokenPosted.current) return;
    tokenPosted.current = true;
    void (async () => {
      try {
        const response = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        });
        setStep(response.ok ? "verified" : response.status === 400 ? "invalid" : "failed");
      } catch {
        setStep("offline");
      }
    })();
  }, [token]);

  // Once the answer is in, the heading takes focus so the new state is read out.
  useEffect(() => {
    if (step !== "checking") heading.current?.focus();
  }, [step]);

  return (
    <PageShell>
      <Present eyebrow="Host" title={STEPS[step].title} headingRef={heading} />
      {STEPS[step].body}
    </PageShell>
  );
}
