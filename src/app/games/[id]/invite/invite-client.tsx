"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { CheckIcon, MailIcon, WarningIcon } from "@/ui/icons";
import { HostAccount } from "@/ui/host-account";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { WarnBanner } from "@/ui/status";

/** One address's outcome, as POST /api/games/[id]/invites answers it, plus a duplicate found in this form. */
type ResultStatus = "invited" | "resent" | "already-joined" | "emails-stopped" | "not-sent" | "invalid" | "duplicate";
type Result = { email: string; status: ResultStatus };

/** What stopped the form, said in words above it. The server decides the answers from the API; the rest is the form's own checks. */
type Problem = "missing" | "invalid" | "permission" | "too-many" | "offline" | "failed" | "not-found" | "signed-out";

const MESSAGES: Record<Problem, { title: string; text: ReactNode }> = {
  missing: { title: "Enter at least one email address", text: "Add the email address of each person you want to invite, then send the invites." },
  invalid: {
    title: "Check these email addresses",
    text: "An address that does not look like name@example.com cannot be invited. Fix the marked boxes and send again.",
  },
  permission: {
    title: "Confirm you have permission to invite these people",
    text: "Tick the permission box to say each person has agreed to be invited to this game. Only invite people who have agreed — their invite email gives them a personal link to their seat.",
  },
  "too-many": { title: "Too many addresses at once", text: "Send at most 50 invites in one go, then invite the rest." },
  offline: { title: "We couldn't reach the server", text: "Check your connection and try again. Nothing was sent." },
  failed: { title: "The invites were not sent", text: "Something went wrong on our side. Try again in a moment." },
  "not-found": { title: "We could not find that game", text: "It may have ended or been deleted. Go back to your games and open it again." },
  "signed-out": { title: "You are not logged in", text: "Log in as the host to invite players to this game." },
};

const MESSAGE_ID = "invite-msg";
const PERMISSION_HELP_ID = "invite-permission-help";
const MAX_PER_REQUEST = 50;

/** The same shape the server accepts: it trims, lowercases and checks with this pattern (see normaliseEmail). */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function resultText({ email, status }: Result): string {
  switch (status) {
    case "invited":
      return `Invite sent to ${email}.`;
    case "resent":
      return `New invite link sent to ${email}. The previous link no longer works.`;
    case "already-joined":
      return `${email} has already joined this game, so no new invite was sent.`;
    case "emails-stopped":
      return `${email} has stopped emails for this game, so no invite was sent.`;
    case "not-sent":
      return `We could not send an invite to ${email} right now. Invite emails may be off for this game or today's email limit has been reached — try again later.`;
    case "invalid":
      return `${email} is not a valid email address.`;
    case "duplicate":
      return `${email} appeared more than once, so only one invite was sent to that address.`;
  }
}

function resultIcon(status: ResultStatus): ReactNode {
  if (status === "invited" || status === "resent") return <MailIcon />;
  if (status === "already-joined") return <CheckIcon />;
  return <WarningIcon />;
}

/**
 * The host invites players by email: several addresses in one form, and a permission checkbox that must be
 * ticked first. Each address gets a personal invite link by email. The server dedupes and checks every
 * address again; this screen says plainly what happened to each one, including duplicates typed twice.
 */
export function InviteClient({ gameId, gameName }: { gameId: string; gameName: string }) {
  const [emails, setEmails] = useState<string[]>([""]);
  const [permission, setPermission] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [focusNewRow, setFocusNewRow] = useState<number | null>(null);

  const checkboxRef = useRef<HTMLInputElement>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusNewRow !== null) {
      document.getElementById(`invite-email-${focusNewRow}`)?.focus();
      setFocusNewRow(null);
    }
  }, [emails, focusNewRow]);

  // When the results appear, the heading takes focus so it is read out.
  const shownResultsOnce = useRef(false);
  useEffect(() => {
    if (shownResultsOnce.current) resultsHeadingRef.current?.focus();
    shownResultsOnce.current = true;
  }, [results]);

  function setEmailAt(index: number, value: string) {
    setEmails((current) => current.map((email, i) => (i === index ? value : email)));
    setFieldErrors((current) => {
      if (!(index in current)) return current;
      const next = { ...current };
      delete next[index];
      return next;
    });
  }

  function addEmail() {
    setFocusNewRow(emails.length);
    setEmails((current) => [...current, ""]);
  }

  function removeEmail(index: number) {
    setEmails((current) => current.filter((_, i) => i !== index));
    setFieldErrors((current) => {
      const next: Record<number, string> = {};
      for (const [key, message] of Object.entries(current)) {
        const at = Number(key);
        if (at !== index) next[at > index ? at - 1 : at] = message;
      }
      return next;
    });
    setFocusNewRow(Math.max(0, index - 1));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;

    const entries = emails.map((email, index) => ({ index, shown: email.trim(), address: email.trim().toLowerCase() })).filter((entry) => entry.address !== "");
    if (entries.length === 0) {
      setProblem("missing");
      firstInputRef.current?.focus();
      return;
    }

    const seen = new Set<string>();
    const unique: typeof entries = [];
    const duplicates: Result[] = [];
    for (const entry of entries) {
      if (seen.has(entry.address)) duplicates.push({ email: entry.address, status: "duplicate" });
      else {
        seen.add(entry.address);
        unique.push(entry);
      }
    }

    const invalid = unique.filter((entry) => !EMAIL_PATTERN.test(entry.address));
    if (invalid.length > 0) {
      setFieldErrors(Object.fromEntries(invalid.map((entry) => [entry.index, `${entry.shown} is not a valid email address. It should look like name@example.com.`])));
      setProblem("invalid");
      document.getElementById(`invite-email-${invalid[0]!.index}`)?.focus();
      return;
    }
    if (unique.length > MAX_PER_REQUEST) {
      setProblem("too-many");
      return;
    }
    if (!permission) {
      setProblem("permission");
      checkboxRef.current?.focus();
      return;
    }

    setSending(true);
    setProblem(null);
    setFieldErrors({});
    try {
      const response = await fetch(`/api/games/${gameId}/invites`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ permissionToInvite: true, emails: unique.map((entry) => entry.address) }),
      });
      if (response.status === 401) return setProblem("signed-out");
      if (response.status === 404) return setProblem("not-found");
      if (!response.ok) {
        const body: { error?: string } = await response.json().catch(() => ({}));
        if (body.error === "permission-required") {
          setProblem("permission");
          checkboxRef.current?.focus();
        } else if (body.error === "invalid-emails") setProblem("invalid");
        else setProblem("failed");
        return;
      }
      const { results: answered } = (await response.json()) as { results: Result[] };
      setResults([...answered, ...duplicates]);
      setEmails([""]);
    } catch {
      setProblem("offline");
    } finally {
      setSending(false);
    }
  }

  const message = problem ? MESSAGES[problem] : null;
  const describe = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount />}>
      <Link href={`/games/${gameId}`} className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to the game
      </Link>
      <div className="we-stack" style={{ gap: 10 }}>
        <h1 className="we-display we-page-title">Invite players</h1>
        <p className="we-muted" style={{ margin: 0 }}>
          Add players to {gameName} by email. Each person gets one email with a personal link to their seat — they choose their display name when they
          open it.
        </p>
      </div>

      {message ? (
        <WarnBanner id={MESSAGE_ID} title={message.title}>
          {message.text}
        </WarnBanner>
      ) : null}
      {problem === "signed-out" ? (
        <LinkButton href="/login" variant="primary">
          Log in
        </LinkButton>
      ) : null}

      <form className="we-card we-form" onSubmit={onSubmit} noValidate aria-label="Invite players by email">
        {emails.map((email, index) => {
          const error = fieldErrors[index];
          return (
            <div className="we-field" key={index}>
              <label className="we-label" htmlFor={`invite-email-${index}`}>
                Email address {index + 1}
              </label>
              <div className="we-email-row">
                <input
                  ref={index === 0 ? firstInputRef : undefined}
                  className="we-input"
                  id={`invite-email-${index}`}
                  name={`email-${index + 1}`}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={email}
                  onChange={(event) => setEmailAt(index, event.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={describe(error && `invite-email-error-${index}`, error && MESSAGE_ID)}
                />
                {emails.length > 1 ? (
                  <Button className="we-email-remove" onClick={() => removeEmail(index)} aria-label={`Remove email address ${index + 1}`}>
                    Remove
                  </Button>
                ) : null}
              </div>
              {error ? (
                <span id={`invite-email-error-${index}`} className="we-field-error">
                  <WarningIcon /> {error}
                </span>
              ) : null}
            </div>
          );
        })}

        <Button onClick={addEmail} style={{ alignSelf: "flex-start" }}>
          Add another email
        </Button>

        <div className="we-field">
          <label className="we-check" htmlFor="invite-permission">
            <input
              ref={checkboxRef}
              id="invite-permission"
              type="checkbox"
              checked={permission}
              onChange={(event) => setPermission(event.target.checked)}
              aria-invalid={problem === "permission" ? true : undefined}
              aria-describedby={describe(PERMISSION_HELP_ID, problem === "permission" && MESSAGE_ID)}
            />
            <span className="we-stack" style={{ gap: 2 }}>
              <span className="we-label">I have permission to invite these people</span>
              <span id={PERMISSION_HELP_ID} className="we-help">
                Only tick this if each person above has agreed to be invited to this game. They will each get one invite email with a personal link —
                please do not add addresses of people who have not agreed.
              </span>
            </span>
          </label>
        </div>

        <div className="we-form-foot">
          <Button type="submit" variant="primary" aria-disabled={sending}>
            {sending ? "Sending invites…" : "Send invitations"}
          </Button>
        </div>
      </form>

      {results ? (
        <Card labelledBy="invite-results-title">
          <div className="we-stack">
            <h2 id="invite-results-title" ref={resultsHeadingRef} tabIndex={-1} className="we-title" style={{ fontSize: 22, color: "var(--b900)" }}>
              Results
            </h2>
            <ul role="list" className="we-list">
              {results.map((result, index) => (
                <li key={`${result.email}-${index}`} className="we-result-row">
                  {resultIcon(result.status)}
                  <span>{resultText(result)}</span>
                </li>
              ))}
            </ul>
            <p className="we-muted" style={{ margin: 0 }}>
              People who open their link choose a display name before they appear in the game. Invitations are not listed as players until then.
            </p>
          </div>
        </Card>
      ) : null}

      <nav aria-label="Invite help" className="we-links">
        <Link className="we-btn we-btn-quiet" href="/privacy">
          What we store
        </Link>
      </nav>
    </PageShell>
  );
}
