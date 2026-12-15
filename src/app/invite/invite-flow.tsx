"use client";

import { useEffect, useState, type FormEvent } from "react";

type Step = "loading" | "invalid" | "continue" | "new-device" | "code" | "name" | "done";

const DO_NOT_FORWARD = "This link is your personal key to your seat. Please do not forward it to anyone.";

/**
 * Opening the link only previews the invite. Nothing is claimed until Continue is pressed, so mail scanners cannot burn it.
 * A link that was already claimed on another device signs a new device in only with a code emailed to the player.
 */
export function InviteFlow({ token }: { token: string }) {
  const [step, setStep] = useState<Step>("loading");
  const [gameName, setGameName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);

  useEffect(() => {
    void (async () => {
      const response = await fetch(`/api/invites/preview?token=${encodeURIComponent(token)}`);
      const preview = response.ok ? await response.json() : null;
      if (!preview || preview.claimed) {
        // This device may already hold the seat: pick up at the name step if it was skipped.
        const me = await fetch("/api/me");
        if (me.ok) return setStep((await me.json()).displayName == null ? "name" : "done");
        return setStep(preview?.claimed ? "new-device" : "invalid");
      }
      setGameName(preview.gameName);
      setStep("continue");
    })();
  }, [token]);

  async function onContinue() {
    setError("");
    const response = await fetch("/api/invites/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) return setStep("invalid");
    setStep((await response.json()).needsDisplayName ? "name" : "done");
  }

  async function onRequestCode() {
    setError("");
    const response = await fetch("/api/signin/request-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) return setError("Something went wrong. Try again in a moment.");
    setCodeRequested(true);
    setStep("code");
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
    const response = await fetch("/api/signin/verify-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, code }),
    });
    if (response.ok) return setStep((await response.json()).needsDisplayName ? "name" : "done");
    setError("That code did not work. It may have expired or been used up. You can ask for a new one.");
  }

  async function onName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = event.currentTarget;
    const displayName = String(new FormData(form).get("displayName") ?? "");
    // `required` would let spaces through, so the check is made here, in words that can be read out.
    if (!displayName.trim()) {
      (form.elements.namedItem("displayName") as HTMLInputElement).focus();
      return setError("Enter a display name.");
    }
    const response = await fetch("/api/me/display-name", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    });
    if (response.ok) return setStep("done");
    const { error: code } = await response.json();
    setError(code === "display-name-taken" ? "Someone in this game already has that name. Try another." : "Use 1 to 40 characters.");
  }

  if (step === "loading") return <p>Checking your invite…</p>;
  if (step === "invalid") {
    return (
      <>
        <h1>This invite link does not work</h1>
        <p>It may have been replaced by a newer one, or it is not valid. Ask the host to send you a fresh invite.</p>
      </>
    );
  }
  if (step === "continue") {
    return (
      <>
        <h1>You are invited{gameName ? ` to ${gameName}` : ""}</h1>
        <p>Choose Continue to take your seat. This device will stay signed in.</p>
        <button onClick={onContinue}>Continue</button>
        <p>{DO_NOT_FORWARD}</p>
      </>
    );
  }
  if (step === "new-device" || step === "code") {
    return (
      <>
        <h1>Sign in on this device</h1>
        <p>
          This link has already been used on another device. To sign in here too, we will email a six-digit code to the address
          your invite was sent to.
        </p>
        {step === "new-device" ? (
          <button onClick={onRequestCode}>Email me a code</button>
        ) : (
          <>
            {codeRequested && (
              <p role="status">If this link is valid, a code is on its way. It expires in 10 minutes. Check your spam folder if you do not see it.</p>
            )}
            <form onSubmit={onCode}>
              <input
                name="code"
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                aria-label="Six-digit code"
              />{" "}
              <button type="submit">Sign in</button>
            </form>
            <p>
              <button onClick={onRequestCode}>Email me a new code</button>
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <p>{DO_NOT_FORWARD}</p>
      </>
    );
  }
  if (step === "name") {
    return (
      <>
        <h1>Pick a display name</h1>
        <p>This is how the others in the game will see you. It must be different from everyone else&apos;s.</p>
        <form onSubmit={onName} noValidate>
          <input
            name="displayName"
            required
            maxLength={40}
            autoComplete="nickname"
            aria-label="Display name"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "display-name-error" : undefined}
          />{" "}
          <button type="submit">Save</button>
        </form>
        {error && (
          <p id="display-name-error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <h1>You are in</h1>
      <p>Your seat is saved on this device. We will email you when it is nearly your turn.</p>
      <p>{DO_NOT_FORWARD}</p>
    </>
  );
}
