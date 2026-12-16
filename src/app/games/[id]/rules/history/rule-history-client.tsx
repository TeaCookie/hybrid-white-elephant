"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { changedRuleLines, parseQuickChange, ruleRows, type QuickChangeField } from "@/client/rule-history";
import type { Rules } from "@/engine";
import { Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { LockIcon, WarningIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { OkBanner, WarnBanner } from "@/ui/status";

/** What GET /api/games/[id] answers, narrowed to what this screen needs. */
type BoardData = {
  version: number;
  ruleVersion: number;
  rules: Rules;
  ruleVersions: { version: number; rules: Rules }[];
  finalSwapFrozen: boolean;
  ended: boolean;
};
type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; board: BoardData };

/** Why the final-swap percentage stops changing: said wherever the frozen value is shown. */
const FROZEN_REASON = "This can't change now that the last regular turn has begun.";
const STALE = "The game changed since you opened this screen, so your change wasn't saved. Here is the latest history — make your change again and save.";
const OFFLINE = "We could not reach the server. Check your connection and try again.";
const NOT_SAVED = "Your change wasn't saved. Try again.";

type Errors = Partial<Record<QuickChangeField, string>>;

/** Every version the game has had, oldest first; a board that carries only the rules in force still gets its one version. */
function versionsOf(board: BoardData): { version: number; rules: Rules }[] {
  if (board.ruleVersions?.length) return [...board.ruleVersions].sort((a, b) => a.version - b.version);
  return board.ruleVersion >= 1 ? [{ version: board.ruleVersion, rules: board.rules }] : [];
}

/** An error in words beside its field, with the warning icon. Colour never carries it alone. */
function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <span id={id} role="alert" style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 13, fontWeight: 600, color: "var(--b900)" }}>
      <WarningIcon />
      <span>{children}</span>
    </span>
  );
}

/** The card for one rule version: its number, whether it is the one in force, and every value it held. */
function VersionCard({
  entry,
  previous,
  isCurrent,
  frozen,
}: {
  entry: { version: number; rules: Rules };
  previous: Rules | null;
  isCurrent: boolean;
  frozen: boolean;
}) {
  const headingId = `rule-version-${entry.version}`;
  const changes = previous ? changedRuleLines(previous, entry.rules) : [];
  return (
    <Card labelledBy={headingId}>
      <div className="we-stack" style={{ gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 id={headingId} className="we-title we-section-title">
            Version {entry.version}
          </h3>
          {isCurrent && <span className="we-chip we-chip-now">Current</span>}
        </div>
        {previous === null ? (
          <p className="we-small we-muted" style={{ margin: 0 }}>
            The rules the game started with.
          </p>
        ) : changes.length > 0 ? (
          <p className="we-small we-muted" style={{ margin: 0 }}>
            Changed from version {entry.version - 1}: {changes.join(" ")}
          </p>
        ) : null}
        <dl className="we-rule-rows">
          {ruleRows(entry.rules).map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>
                {row.value}
                {isCurrent && frozen && row.label === "Final swap percentage" && (
                  <span className="we-help we-rule-frozen">
                    <LockIcon />
                    <span>Frozen: {FROZEN_REASON}</span>
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

export function RuleHistoryClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [stealLimit, setStealLimit] = useState("");
  const [finalSwapPercent, setFinalSwapPercent] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const showBoard = useCallback((board: BoardData) => {
    setView({ kind: "ready", board });
    setStealLimit(String(board.rules.stealLimit));
    setFinalSwapPercent(String(board.rules.finalSwapPercent));
  }, []);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetch(`/api/games/${gameId}`, { cache: "no-store" });
      if (response.status === 401) setView({ kind: "signed-out" });
      if (response.status === 404) setView({ kind: "missing" });
      if (!response.ok) return false;
      const body: { board: BoardData } = await response.json();
      showBoard(body.board);
      return true;
    } catch {
      return false;
    }
  }, [gameId, showBoard]);

  const loadOrFailed = useCallback(async () => {
    if (!(await load())) setView((current) => (current.kind === "loading" || current.kind === "failed" ? { kind: "failed" } : current));
  }, [load]);

  useEffect(() => {
    void loadOrFailed();
  }, [loadOrFailed]);

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.kind !== "ready" || saving || view.board.ended) return;
    const { board } = view;
    setFormError("");
    setSavedVersion(null);

    const { errors: invalid, changes } = parseQuickChange(board.rules, stealLimit, finalSwapPercent);
    if (Object.keys(invalid).length > 0) {
      setErrors(invalid);
      document.getElementById(invalid.stealLimit ? "quick-steal-limit" : "quick-final-swap-percent")?.focus();
      return;
    }
    if (Object.keys(changes).length === 0) {
      setErrors({});
      return setFormError("You haven't changed anything yet. Change a value, then save.");
    }

    setErrors({});
    setSaving(true);
    try {
      const response = await fetch(`/api/games/${gameId}/rules`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: board.version, changes }),
      });
      const body: { error?: string; board?: BoardData } = await response.json().catch(() => ({}));
      if (response.ok && body.board) {
        showBoard(body.board);
        setSavedVersion(body.board.ruleVersion);
        return;
      }
      if (body.error === "stale-version") {
        if (body.board) showBoard(body.board);
        else await load();
        setErrors({});
        setFormError(STALE);
        return;
      }
      if (body.error === "no-changes") return setFormError("You haven't changed anything yet. Change a value, then save.");
      if (body.error === "invalid-steal-limit") {
        setErrors({ stealLimit: "Enter a whole number from 1 to 10." });
        document.getElementById("quick-steal-limit")?.focus();
        return;
      }
      if (body.error === "invalid-final-swap-percent" || body.error === "final-swap-frozen") {
        setErrors({
          finalSwapPercent:
            body.error === "final-swap-frozen"
              ? "The final-swap percentage can't change now that the last regular turn has begun."
              : "Enter a whole number from 0 to 100.",
        });
        return;
      }
      setFormError(body.error === "game-ended" ? "This game has ended, so its rules can't be changed." : NOT_SAVED);
    } catch {
      // The values stay on screen: if the save secretly landed, the next save meets the stale-version message.
      setFormError(OFFLINE);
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
            <p>Log in as the host to see the rule history.</p>
            <LinkButton href="/login" variant="primary">
              Log in
            </LinkButton>
          </>
        )}
        {view.kind === "missing" && <p>We could not find that game.</p>}
        {view.kind === "failed" && (
          <>
            <p role="alert">We could not load this game.</p>
            <Button onClick={() => void loadOrFailed()}>Try again</Button>
          </>
        )}
      </PageShell>
    );
  }

  const { board } = view;
  const versions = versionsOf(board);
  const frozen = board.finalSwapFrozen;
  const describe = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount />}>
      <Link href={`/games/${gameId}`} className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to the game
      </Link>
      <div className="we-stack" style={{ gap: 10 }}>
        <h1 className="we-display we-page-title">Rule history</h1>
        <p className="we-muted" style={{ margin: 0 }}>
          Version {board.ruleVersion} is in force now. Every change saves the next version and applies only going
          forward — earlier versions stay as they were.
        </p>
      </div>

      {savedVersion !== null && (
        <OkBanner>
          Saved. These rules are now version {savedVersion} and apply only going forward — turns already played keep
          the rules they started under.
        </OkBanner>
      )}
      {formError && <WarnBanner title="Your change wasn't saved">{formError}</WarnBanner>}
      {frozen && (
        <WarnBanner title="Final-swap percentage is frozen" icon={<LockIcon />}>
          {FROZEN_REASON} Other rules can still change.
        </WarnBanner>
      )}
      {board.ended && <WarnBanner title="This game has ended">Its rule history is a record now and can't be changed.</WarnBanner>}

      {!board.ended && (
        <form
          className="we-form"
          onSubmit={onSave}
          noValidate
          aria-label="Change the steal limit or final swap percentage"
        >
          <Card>
            <div className="we-form we-stack">
              <h2 className="we-title we-section-title">Change a rule</h2>
              <p className="we-help" style={{ margin: 0 }}>
                Saving starts rule version {board.ruleVersion + 1}. It applies only going forward.
              </p>

              <div className="we-field">
                <label className="we-label" htmlFor="quick-steal-limit">
                  Steal limit
                </label>
                <input
                  id="quick-steal-limit"
                  className="we-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10}
                  step={1}
                  value={stealLimit}
                  onChange={(event) => setStealLimit(event.target.value)}
                  aria-invalid={!!errors.stealLimit}
                  aria-describedby={describe("quick-steal-limit-help", errors.stealLimit && "quick-steal-limit-error")}
                />
                <span id="quick-steal-limit-help" className="we-help">
                  How many times a gift may be stolen before it locks. From 1 to 10.
                </span>
                {errors.stealLimit && <FieldError id="quick-steal-limit-error">{errors.stealLimit}</FieldError>}
              </div>

              <div className="we-field">
                <label className="we-label" htmlFor="quick-final-swap-percent">
                  Final swap percentage
                </label>
                <input
                  id="quick-final-swap-percent"
                  className="we-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={finalSwapPercent}
                  disabled={frozen}
                  onChange={(event) => setFinalSwapPercent(event.target.value)}
                  aria-invalid={!!errors.finalSwapPercent}
                  aria-describedby={describe(
                    "quick-final-swap-help",
                    frozen && "quick-final-swap-frozen-note",
                    errors.finalSwapPercent && "quick-final-swap-error",
                  )}
                />
                <span id="quick-final-swap-help" className="we-help">
                  The share of players, by original draw position, offered a final swap. From 0 to 100; 0 turns it off.
                </span>
                {frozen && (
                  <span id="quick-final-swap-frozen-note" className="we-help we-rule-frozen">
                    <LockIcon />
                    <span>Frozen: {FROZEN_REASON}</span>
                  </span>
                )}
                {errors.finalSwapPercent && <FieldError id="quick-final-swap-error">{errors.finalSwapPercent}</FieldError>}
              </div>

              <div className="we-form-foot">
                <Button type="submit" variant="primary" aria-disabled={saving}>
                  {saving ? "Saving…" : "Save change"}
                </Button>
              </div>
            </div>
          </Card>
        </form>
      )}

      <section aria-labelledby="rule-versions-title" className="we-stack" style={{ gap: 12 }}>
        <h2 id="rule-versions-title" className="we-title we-section-title">
          Rule versions
        </h2>
        {versions.length === 0 ? (
          <p className="we-muted" style={{ margin: 0 }}>
            No rule versions yet.
          </p>
        ) : (
          <ul role="list" className="we-list">
            {[...versions].reverse().map((entry) => (
              <li key={entry.version}>
                <VersionCard
                  entry={entry}
                  previous={versions.find((candidate) => candidate.version === entry.version - 1)?.rules ?? null}
                  isCurrent={entry.version === board.ruleVersion}
                  frozen={frozen}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageShell>
  );
}

