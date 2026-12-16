"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { WarningIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { OkBanner } from "@/ui/status";

/** What GET /api/games/[id]/members answers, for the host only. Members are people in the game; invitations are not. */
type Member = {
  id: string;
  host: boolean;
  email: string | null;
  displayName: string | null;
  player: boolean;
  helper: boolean;
  emailsStopped: boolean;
  outOfGame: boolean;
};
type Invitation = { id: string; email: string | null; opened: boolean; emailsStopped: boolean };
type MembersData = { members: Member[]; invitations: Invitation[] };
type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; data: MembersData };

const ERRORS: Record<string, string> = {
  "display-name-taken": "That name is already taken in this game. Choose another name.",
  "invalid-display-name": "Enter a name of 1 to 40 characters, without control characters.",
  "names-locked": "Names are locked now the draw has run, so this name cannot be changed.",
  "not-found": "We could not find that person. They may have left the game.",
};

/** The words for a person's role. A person may be a player, a helper, both or neither; the host is never a helper. */
function roleWords(member: Member): string[] {
  if (member.host) return member.player ? ["Host", "Player"] : ["Host"];
  const words: string[] = [];
  if (member.helper) words.push("Helper");
  if (member.player) words.push("Player");
  return words.length > 0 ? words : ["Member"];
}

/** Role and joined state as chips: fill and words together, never colour alone. */
function Chips({ words, joined }: { words: string[]; joined: boolean }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {words.map((word) => (
        <span key={word} className="we-chip we-chip-now">
          {word}
        </span>
      ))}
      <span className={`we-chip ${joined ? "we-chip-opened" : "we-chip-unopened"}`}>{joined ? "Joined" : "Not yet joined"}</span>
    </div>
  );
}

export function MembersClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const renameButtons = useRef(new Map<string, HTMLButtonElement | null>());
  const nameInput = useRef<HTMLInputElement>(null);
  /** The member whose Rename button takes focus when the form closes. */
  const focusOnClose = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/games/${gameId}/members`, { cache: "no-store" });
      if (response.status === 401) return setView({ kind: "signed-out" });
      if (response.status === 404) return setView({ kind: "missing" });
      if (!response.ok) throw new Error(`members answered ${response.status}`);
      const data: MembersData = await response.json();
      setView({ kind: "ready", data });
    } catch {
      setView((current) => (current.kind === "loading" || current.kind === "failed" ? { kind: "failed" } : current));
    }
  }, [gameId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Opening the form puts focus in the name field; closing it gives focus back to that person's Rename button.
  useEffect(() => {
    if (editingId) nameInput.current?.focus();
    else if (focusOnClose.current) {
      renameButtons.current.get(focusOnClose.current)?.focus();
      focusOnClose.current = null;
    }
  }, [editingId]);

  function openRename(member: Member) {
    setSaved("");
    setError("");
    setDraft(member.displayName ?? "");
    setEditingId(member.id);
  }

  function closeRename() {
    focusOnClose.current = editingId;
    setEditingId(null);
    setError("");
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId || saving) return;
    const memberId = editingId;
    const displayName = draft;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/games/${gameId}/members/${memberId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      const body: { displayName?: string; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(ERRORS[body.error ?? ""] ?? "Something went wrong. Try again.");
        nameInput.current?.focus();
        return;
      }
      const clean = body.displayName ?? displayName.trim();
      setView((current) =>
        current.kind === "ready"
          ? {
              kind: "ready",
              data: {
                ...current.data,
                members: current.data.members.map((m) => (m.id === memberId ? { ...m, displayName: clean } : m)),
              },
            }
          : current,
      );
      const before = view.kind === "ready" ? view.data.members.find((m) => m.id === memberId)?.displayName : undefined;
      setSaved(before ? `Renamed ${before} to ${clean}.` : `Name saved as ${clean}.`);
      focusOnClose.current = memberId;
      setEditingId(null);
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
      nameInput.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  if (view.kind !== "ready") {
    return (
      <PageShell>
        {view.kind === "loading" && <p role="status">Loading…</p>}
        {view.kind === "signed-out" && (
          <>
            <p>Log in as the host to see the members of this game.</p>
            <LinkButton href="/login" variant="primary">
              Log in
            </LinkButton>
          </>
        )}
        {view.kind === "missing" && <p>We could not find that game.</p>}
        {view.kind === "failed" && (
          <>
            <p role="alert">We could not load the members.</p>
            <Button onClick={() => void load()}>Try again</Button>
          </>
        )}
      </PageShell>
    );
  }

  const { members, invitations } = view.data;
  const inputId = editingId ? `new-name-${editingId}` : "new-name";
  const helpId = `${inputId}-help`;
  const errorId = `${inputId}-error`;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount />}>
      <Link href={`/games/${gameId}`} className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to the game
      </Link>
      <div className="we-stack" style={{ gap: 10 }}>
        <h1 className="we-display we-page-title">Members</h1>
        <p className="we-muted" style={{ margin: 0 }}>
          Everyone in this game, with their role and whether they have joined. Only you can see email addresses here.
        </p>
      </div>

      {saved && <OkBanner>{saved}</OkBanner>}

      <h2 className="we-title we-section-title">Members ({members.length})</h2>
      {members.length === 0 ? (
        <div className="we-card">
          <div className="we-stack" style={{ gap: 8 }}>
            <h3 className="we-gift-label">No members yet</h3>
            <p className="we-muted" style={{ margin: 0 }}>
              Nobody has joined yet. People take their seat when they choose a display name from their invitation.
            </p>
          </div>
        </div>
      ) : (
        <ul role="list" className="we-list">
          {members.map((member) => {
            const name = member.displayName ?? "A member who has left";
            const editing = editingId === member.id;
            return (
              <li key={member.id} className="we-card we-stack" style={{ gap: 10 }}>
                <h3 className="we-gift-label" style={{ overflowWrap: "anywhere" }}>
                  {name}
                </h3>
                <Chips words={roleWords(member)} joined />
                <p className="we-small" style={{ margin: 0, overflowWrap: "anywhere" }}>
                  <span className="we-muted">Email: </span>
                  {member.email ?? <span className="we-muted">No email address recorded</span>}
                </p>
                {member.outOfGame && <p className="we-small we-muted" style={{ margin: 0 }}>Removed from the game by the host.</p>}
                {member.emailsStopped && <p className="we-small we-muted" style={{ margin: 0 }}>Stopped emails for this game.</p>}
                {editing ? (
                  <form onSubmit={onSave} noValidate className="we-form">
                    <div className="we-field">
                      <label className="we-label" htmlFor={inputId}>
                        New display name for {name}
                      </label>
                      <input
                        ref={nameInput}
                        id={inputId}
                        name="displayName"
                        type="text"
                        className="we-input"
                        value={draft}
                        autoComplete="off"
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${errorId} ${helpId}` : helpId}
                        onChange={(event) => setDraft(event.target.value)}
                      />
                      <p id={helpId} className="we-help" style={{ margin: 0 }}>
                        Names are unique in this game and lock when the draw runs.
                      </p>
                      {error && (
                        <p id={errorId} role="alert" style={{ margin: 0, fontWeight: 600, display: "flex", gap: 8 }}>
                          <WarningIcon />
                          <span>{error}</span>
                        </p>
                      )}
                    </div>
                    <div className="we-confirm-actions">
                      <Button type="button" aria-disabled={saving} onClick={() => !saving && closeRename()}>
                        Cancel
                      </Button>
                      <Button type="submit" variant="primary" aria-disabled={saving}>
                        {saving ? "Saving…" : "Save name"}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button
                    ref={(element) => {
                      renameButtons.current.set(member.id, element);
                    }}
                    style={{ alignSelf: "flex-start" }}
                    onClick={() => openRename(member)}
                  >
                    Rename {name}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {invitations.length > 0 && (
        <>
          <h2 className="we-title we-section-title">Invitations ({invitations.length})</h2>
          <p className="we-muted" style={{ margin: 0 }}>
            Waiting to choose a display name. They are not in the game yet, so they cannot be renamed, tagged with a gift or
            drawn.
          </p>
          <ul role="list" className="we-list">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="we-card we-stack" style={{ gap: 10 }}>
                <h3 className="we-gift-label" style={{ overflowWrap: "anywhere" }}>
                  {invitation.email ?? "An invitation with no address recorded"}
                </h3>
                <Chips words={["Invitation"]} joined={false} />
                <p className="we-small we-muted" style={{ margin: 0 }}>
                  {invitation.opened ? "Opened the invitation, but has not chosen a display name yet." : "Invitation sent, not opened yet."}
                </p>
                {invitation.emailsStopped && <p className="we-small we-muted" style={{ margin: 0 }}>Stopped emails for this game.</p>}
              </li>
            ))}
          </ul>
        </>
      )}

      <Card>
        <p className="we-small we-muted" style={{ margin: 0 }}>
          A person joins by choosing their own display name from their invitation. Renaming here only fixes a name that
          is unclear, and cannot name someone who has not joined yet.
        </p>
      </Card>
    </PageShell>
  );
}
