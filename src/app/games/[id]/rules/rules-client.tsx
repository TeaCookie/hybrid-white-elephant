"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  changedRules,
  formValuesFromRules,
  RULES_ERROR_FIELDS,
  RULES_FIELD_MESSAGES,
  validateRulesForm,
  type RulesField,
  type RulesFormValues,
} from "@/client/rules-form";
import type { Rules, Weekday } from "@/engine";
import { BlockedButton, Button, LinkButton } from "@/ui/buttons";
import { HostAccount } from "@/ui/host-account";
import { WarningIcon } from "@/ui/icons";
import { Card, PageShell, RoleChip } from "@/ui/page-shell";
import { OkBanner, WarnBanner } from "@/ui/status";

/** What GET /api/games/[id] answers, narrowed to what this screen needs. */
type GameBoard = {
  version: number;
  ruleVersion: number;
  rules: Rules;
  finalSwapFrozen: boolean;
  ended: boolean;
};
type Loaded = { board: GameBoard; values: RulesFormValues };
type View = { kind: "loading" | "signed-out" | "missing" | "failed" } | { kind: "ready"; loaded: Loaded };

const FIELD_IDS: Record<RulesField, string> = {
  stealLimit: "steal-limit",
  maxStealsPerChain: "max-steals-per-chain",
  finalSwapPercent: "final-swap-percent",
  timezone: "timezone",
  workingDays: "working-day-monday",
  workingHours: "working-hours-start",
  reminderTime: "reminder-time",
  deadlineWorkingDays: "deadline-working-days",
};

const DAYS: { value: Weekday; name: string }[] = [
  { value: 0, name: "Sunday" },
  { value: 1, name: "Monday" },
  { value: 2, name: "Tuesday" },
  { value: 3, name: "Wednesday" },
  { value: 4, name: "Thursday" },
  { value: 5, name: "Friday" },
  { value: 6, name: "Saturday" },
];

/** Common zones offered beside the box; any IANA name can still be typed. */
const ZONES = [
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Vancouver",
  "Pacific/Auckland",
  "Australia/Sydney",
  "Asia/Tokyo",
];

const STALE = "The game changed since you opened this screen, so your changes weren't saved. Here are the latest rules — review them, make your changes again, and save.";
const OFFLINE = "We could not reach the server. Check your connection and try again.";
const NOT_SAVED = "Your rules weren't saved. Try again.";

type Errors = Partial<Record<RulesField, string>>;

/** An error in words beside its field, with the icon the design system puts with errors. Colour never carries it alone. */
function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <span id={id} role="alert" style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 13, fontWeight: 600, color: "var(--b900)" }}>
      <WarningIcon />
      <span>{children}</span>
    </span>
  );
}

export function RulesClient({ gameId }: { gameId: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async (): Promise<Loaded | null> => {
    try {
      const response = await fetch(`/api/games/${gameId}`, { cache: "no-store" });
      if (response.status === 401) setView({ kind: "signed-out" });
      if (response.status === 404) setView({ kind: "missing" });
      if (!response.ok) return null;
      const body: { board: GameBoard } = await response.json();
      const loaded: Loaded = { board: body.board, values: formValuesFromRules(body.board.rules) };
      setView({ kind: "ready", loaded });
      return loaded;
    } catch {
      return null;
    }
  }, [gameId]);

  const loadOrFailed = useCallback(async () => {
    if (!(await load())) setView((current) => (current.kind === "loading" || current.kind === "failed" ? { kind: "failed" } : current));
  }, [load]);

  useEffect(() => {
    void loadOrFailed();
  }, [loadOrFailed]);

  function update(loaded: Loaded, values: RulesFormValues) {
    setView({ kind: "ready", loaded: { ...loaded, values } });
  }

  function focusFirstInvalid(next: Errors) {
    const field = (Object.keys(FIELD_IDS) as RulesField[]).find((key) => next[key]);
    if (field) document.getElementById(FIELD_IDS[field])?.focus();
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.kind !== "ready" || saving || view.loaded.board.ended) return;
    const { loaded } = view;
    setFormError("");
    setSavedVersion(null);

    const { errors: invalid, rules } = validateRulesForm(loaded.values);
    if (!rules) {
      setErrors(invalid);
      focusFirstInvalid(invalid);
      return;
    }
    const changes = changedRules(loaded.board.rules, rules);
    if (Object.keys(changes).length === 0) {
      setErrors({});
      return setFormError("You haven't changed anything yet. Change a rule, then save.");
    }

    setErrors({});
    setSaving(true);
    try {
      const response = await fetch(`/api/games/${gameId}/rules`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: loaded.board.version, changes }),
      });
      const body: { error?: string; board?: GameBoard } = await response.json().catch(() => ({}));
      if (response.ok && body.board) {
        const board = body.board;
        setView({ kind: "ready", loaded: { board, values: formValuesFromRules(board.rules) } });
        setSavedVersion(board.ruleVersion);
        return;
      }
      if (body.error === "stale-version") {
        // The game's rules may have moved under this screen: show the latest and say why the edits are gone.
        if (body.board) setView({ kind: "ready", loaded: { board: body.board, values: formValuesFromRules(body.board.rules) } });
        else await load();
        setErrors({});
        setFormError(STALE);
        heading.current?.focus();
        return;
      }
      if (body.error === "no-changes") return setFormError("You haven't changed anything yet. Change a rule, then save.");
      const field = body.error ? RULES_ERROR_FIELDS[body.error] : undefined;
      if (field && body.error) {
        const message =
          body.error === "final-swap-frozen"
            ? "The final-swap percentage can't change now that the last regular turn has begun."
            : RULES_FIELD_MESSAGES[field];
        const next = { [field]: message } as Errors;
        setErrors(next);
        focusFirstInvalid(next);
        return;
      }
      setFormError(body.error === "game-ended" ? "This game has ended, so its rules can't be changed." : NOT_SAVED);
    } catch {
      // The edits stay on screen: if the save secretly landed, the next save meets the stale-version message.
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
            <p>Log in as the host to edit the rules.</p>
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

  const { board, values } = view.loaded;
  const set = (patch: Partial<RulesFormValues>) => update(view.loaded, { ...values, ...patch });
  const describe = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;
  const invalid = (field: RulesField) => !!errors[field];
  const toggleDay = (day: Weekday, on: boolean) =>
    set({ workingDays: on ? [...values.workingDays, day].sort((a, b) => a - b) : values.workingDays.filter((d) => d !== day) });

  return (
    <PageShell role={<RoleChip>Host</RoleChip>} account={<HostAccount />}>
      <Link href={`/games/${gameId}`} className="we-btn we-btn-quiet" style={{ alignSelf: "flex-start" }}>
        Back to the game
      </Link>
      <div className="we-stack" style={{ gap: 10 }}>
        <h1 ref={heading} tabIndex={-1} className="we-display we-page-title">
          Game rules
        </h1>
        <p className="we-muted" style={{ margin: 0 }}>
          Rule version {board.ruleVersion}. Saving a change starts the next version and applies only going forward.
        </p>
      </div>

      {savedVersion !== null && (
        <OkBanner>
          Saved. These rules are now version {savedVersion} and apply only going forward — turns already played keep the rules they started under.
        </OkBanner>
      )}
      {formError && (
        <WarnBanner title="Your rules weren't saved">{formError}</WarnBanner>
      )}
      {board.ended && <WarnBanner title="This game has ended">Its rules are a record now and can't be changed.</WarnBanner>}

      <form className="we-form" onSubmit={onSave} noValidate aria-label="Game rules">
        <Card>
          <div className="we-form we-stack">
            <h2 className="we-title we-section-title">Stealing</h2>

            <div className="we-field">
              <label className="we-label" htmlFor="steal-limit">
                Steal limit
              </label>
              <input
                id="steal-limit"
                className="we-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                step={1}
                value={values.stealLimit}
                onChange={(event) => set({ stealLimit: event.target.value })}
                aria-invalid={invalid("stealLimit")}
                aria-describedby={describe("steal-limit-help", errors.stealLimit && "steal-limit-error")}
              />
              <span id="steal-limit-help" className="we-help">
                How many times a gift may be stolen before it locks. From 1 to 10.
              </span>
              {errors.stealLimit && <FieldError id="steal-limit-error">{errors.stealLimit}</FieldError>}
            </div>

            <div className="we-opt-row" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label className={`we-opt${values.immediateStealBack ? " we-opt-on" : ""}`} htmlFor="immediate-steal-back">
                <input
                  id="immediate-steal-back"
                  type="checkbox"
                  checked={values.immediateStealBack}
                  onChange={(event) => set({ immediateStealBack: event.target.checked })}
                />
                <span>
                  Allow an immediate steal-back
                  <span className="we-help" style={{ display: "block" }}>
                    A player who was just stolen from can steal the same gift straight back.
                  </span>
                </span>
              </label>
              <label className={`we-opt${values.repeatStealFromSamePerson ? " we-opt-on" : ""}`} htmlFor="repeat-steal-from-same-person">
                <input
                  id="repeat-steal-from-same-person"
                  type="checkbox"
                  checked={values.repeatStealFromSamePerson}
                  onChange={(event) => set({ repeatStealFromSamePerson: event.target.checked })}
                />
                <span>
                  Allow stealing from the same person twice in a row
                  <span className="we-help" style={{ display: "block" }}>
                    The same player can be stolen from by two steals in a row.
                  </span>
                </span>
              </label>
            </div>

            <div className="we-field">
              <label className="we-label" htmlFor="max-steals-per-chain">
                Maximum steals per chain (optional)
              </label>
              <input
                id="max-steals-per-chain"
                className="we-input"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={values.maxStealsPerChain}
                onChange={(event) => set({ maxStealsPerChain: event.target.value })}
                aria-invalid={invalid("maxStealsPerChain")}
                aria-describedby={describe("max-steals-help", errors.maxStealsPerChain && "max-steals-error")}
              />
              <span id="max-steals-help" className="we-help">
                The most steals in one chain of turns. Leave empty for no limit.
              </span>
              {errors.maxStealsPerChain && <FieldError id="max-steals-error">{errors.maxStealsPerChain}</FieldError>}
            </div>

            <div className="we-field">
              <label className="we-label" htmlFor="final-swap-percent">
                Final swap percentage
              </label>
              <input
                id="final-swap-percent"
                className="we-input"
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                value={values.finalSwapPercent}
                disabled={board.finalSwapFrozen}
                onChange={(event) => set({ finalSwapPercent: event.target.value })}
                aria-invalid={invalid("finalSwapPercent")}
                aria-describedby={describe(
                  "final-swap-help",
                  board.finalSwapFrozen && "final-swap-frozen-note",
                  errors.finalSwapPercent && "final-swap-error",
                )}
              />
              <span id="final-swap-help" className="we-help">
                The share of players, by original draw position, offered a final swap. From 0 to 100; 0 turns it off.
              </span>
              {board.finalSwapFrozen && (
                <span id="final-swap-frozen-note" className="we-help">
                  This can't change now that the last regular turn has begun.
                </span>
              )}
              {errors.finalSwapPercent && <FieldError id="final-swap-error">{errors.finalSwapPercent}</FieldError>}
            </div>
          </div>
        </Card>

        <Card>
          <div className="we-form we-stack">
            <h2 className="we-title we-section-title">Times and days</h2>

            <div className="we-field">
              <label className="we-label" htmlFor="timezone">
                Timezone
              </label>
              <input
                id="timezone"
                className="we-input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                list="timezone-suggestions"
                value={values.timezone}
                onChange={(event) => set({ timezone: event.target.value })}
                aria-invalid={invalid("timezone")}
                aria-describedby={describe("timezone-help", errors.timezone && "timezone-error")}
              />
              <datalist id="timezone-suggestions">
                {ZONES.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
              <span id="timezone-help" className="we-help">
                The game's timezone, such as Europe/London, America/New_York or UTC.
              </span>
              {errors.timezone && <FieldError id="timezone-error">{errors.timezone}</FieldError>}
            </div>

            <fieldset className="we-fieldset" aria-describedby={errors.workingDays ? "working-days-error" : undefined}>
              <legend className="we-label">Working days</legend>
              <div className="we-opts">
                {DAYS.map((day) => (
                  <label key={day.value} className={`we-opt${values.workingDays.includes(day.value) ? " we-opt-on" : ""}`} htmlFor={`working-day-${day.name.toLowerCase()}`}>
                    <input
                      id={`working-day-${day.name.toLowerCase()}`}
                      type="checkbox"
                      checked={values.workingDays.includes(day.value)}
                      onChange={(event) => toggleDay(day.value, event.target.checked)}
                    />
                    {day.name}
                  </label>
                ))}
              </div>
              <span className="we-help">The days the working-day clock runs.</span>
              {errors.workingDays && <FieldError id="working-days-error">{errors.workingDays}</FieldError>}
            </fieldset>

            <div className="we-field">
              <label className="we-label" htmlFor="working-hours-start">
                Working day starts
              </label>
              <input
                id="working-hours-start"
                className="we-input"
                type="time"
                value={values.workingStart}
                onChange={(event) => set({ workingStart: event.target.value })}
                aria-invalid={invalid("workingHours")}
                aria-describedby={describe(errors.workingHours && "working-hours-error")}
              />
            </div>
            <div className="we-field">
              <label className="we-label" htmlFor="working-hours-end">
                Working day ends
              </label>
              <input
                id="working-hours-end"
                className="we-input"
                type="time"
                value={values.workingEnd}
                onChange={(event) => set({ workingEnd: event.target.value })}
                aria-invalid={invalid("workingHours")}
                aria-describedby={describe(errors.workingHours && "working-hours-error")}
              />
              {errors.workingHours && <FieldError id="working-hours-error">{errors.workingHours}</FieldError>}
            </div>

            <div className="we-field">
              <label className="we-label" htmlFor="reminder-time">
                Reminder time
              </label>
              <input
                id="reminder-time"
                className="we-input"
                type="time"
                value={values.reminderTime}
                onChange={(event) => set({ reminderTime: event.target.value })}
                aria-invalid={invalid("reminderTime")}
                aria-describedby={describe("reminder-help", errors.reminderTime && "reminder-error")}
              />
              <span id="reminder-help" className="we-help">
                When the reminder goes out on the next working morning, before the working day starts.
              </span>
              {errors.reminderTime && <FieldError id="reminder-error">{errors.reminderTime}</FieldError>}
            </div>

            <div className="we-field">
              <label className="we-label" htmlFor="deadline-working-days">
                Deadline length in working days
              </label>
              <input
                id="deadline-working-days"
                className="we-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                step={1}
                value={values.deadlineWorkingDays}
                onChange={(event) => set({ deadlineWorkingDays: event.target.value })}
                aria-invalid={invalid("deadlineWorkingDays")}
                aria-describedby={describe("deadline-help", errors.deadlineWorkingDays && "deadline-error")}
              />
              <span id="deadline-help" className="we-help">
                How many working days a player has to take their turn. From 1 to 10.
              </span>
              {errors.deadlineWorkingDays && <FieldError id="deadline-error">{errors.deadlineWorkingDays}</FieldError>}
            </div>
          </div>
        </Card>

        <div className="we-form-foot">
          <p className="we-muted" style={{ margin: 0, fontSize: 14 }}>
            Saving starts rule version {board.ruleVersion + 1}. It applies only going forward — turns already played keep the rules they started under.
          </p>
          {board.ended ? (
            <BlockedButton type="submit" why="This game has ended, so its rules can't be changed.">
              Save rules
            </BlockedButton>
          ) : (
            <Button type="submit" variant="primary" aria-disabled={saving}>
              {saving ? "Saving…" : "Save rules"}
            </Button>
          )}
        </div>
      </form>
    </PageShell>
  );
}
