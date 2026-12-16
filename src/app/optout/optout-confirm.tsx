"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/ui/buttons";
import { Card, PageShell } from "@/ui/page-shell";
import { Present } from "@/ui/present";
import { OkBanner, WarnBanner, Working } from "@/ui/status";
import { ThemePicker } from "@/ui/theme-picker";

/** Where the confirmation stands. "working" while the request is in flight. */
type State = "ask" | "working" | "done" | "failed";

const FAILED = { title: "This link does not work", body: "It may be incomplete. Try the link from the email again." };

const COPY = {
  "stop-emails": {
    askTitle: "Stop all emails for this game",
    askBody: "You will stay in the game but we will send you nothing more about it.",
    button: "Stop all emails",
    working: "Stopping your emails…",
    doneTitle: "No more emails",
    doneBody: "We will not email you again about this game. Your seat is unchanged.",
  },
  "remove-me": {
    askTitle: "Remove me and delete my email",
    askBody: "This deletes your email address and takes you out of the game now.",
    button: "Remove me and delete my email",
    working: "Removing you from the game…",
    doneTitle: "You have been removed",
    doneBody: "Your email address has been deleted and your seat is gone.",
  },
} as const;

type Kind = keyof typeof COPY;

/**
 * The emailed link only opens this page; the change is made when the button is pressed, never by a link scanner.
 * A link with no member, token, or a kind that is neither choice cannot be acted on, so it lands straight on the
 * failure message. Once the answer is in, the heading takes focus so the new state is read out.
 */
export function OptOutConfirm({ member, kind, token }: { member: string; kind: string; token: string }) {
  const valid = kind === "stop-emails" || kind === "remove-me";
  const copy = valid ? COPY[kind as Kind] : COPY["stop-emails"];
  const [state, setState] = useState<State>(valid && member && token ? "ask" : "failed");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (state === "done" || state === "failed") heading.current?.focus();
  }, [state]);

  async function confirm() {
    if (state !== "ask") return;
    setState("working");
    try {
      const response = await fetch("/api/optout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ member, kind, token }),
      });
      setState(response.ok ? "done" : "failed");
    } catch {
      setState("failed");
    }
  }

  const title = state === "done" ? copy.doneTitle : state === "failed" ? FAILED.title : copy.askTitle;

  return (
    <PageShell
      footer={
        <Card>
          <ThemePicker />
        </Card>
      }
    >
      <Present eyebrow="Email choices" title={title} headingRef={heading}>
        {state === "ask" || state === "working" ? copy.askBody : undefined}
      </Present>

      {state === "working" ? (
        <Working>{copy.working}</Working>
      ) : state === "done" ? (
        <OkBanner>{copy.doneBody}</OkBanner>
      ) : state === "failed" ? (
        <WarnBanner title={FAILED.title}>{FAILED.body}</WarnBanner>
      ) : (
        <Card>
          <div className="we-stack">
            <p style={{ margin: 0 }}>
              Opening this link from your email has not changed anything. Press the button only if you are sure.
            </p>
            <Button variant="primary" onClick={confirm}>
              {copy.button}
            </Button>
          </div>
        </Card>
      )}
    </PageShell>
  );
}
