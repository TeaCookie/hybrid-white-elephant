import type { Rules, Weekday } from "@/engine";

/** 0 is Sunday, as in `Rules.workingDays`. */
const DAY_NAMES: Record<Weekday, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

/** The working days as one readable line, such as "Monday, Tuesday, Wednesday". */
export function formatWorkingDays(days: readonly Weekday[]): string {
  return days.map((day) => DAY_NAMES[day] ?? String(day)).join(", ");
}

function yesNo(allowed: boolean): string {
  return allowed ? "Allowed" : "Not allowed";
}

/** One numbered rule version as label-and-value rows, in the order the host thinks about them. */
export function ruleRows(rules: Rules): { label: string; value: string }[] {
  return [
    { label: "Steal limit", value: String(rules.stealLimit) },
    { label: "Immediate steal-back", value: yesNo(rules.immediateStealBack) },
    { label: "Stealing from the same person twice in a row", value: yesNo(rules.repeatStealFromSamePerson) },
    { label: "Maximum steals per chain", value: rules.maxStealsPerChain === null ? "No limit" : String(rules.maxStealsPerChain) },
    { label: "Final swap percentage", value: `${rules.finalSwapPercent}%` },
    { label: "Timezone", value: rules.timezone },
    { label: "Working days", value: formatWorkingDays(rules.workingDays) },
    { label: "Working hours", value: `${rules.workingHours.start} to ${rules.workingHours.end}` },
    { label: "Reminder time", value: rules.reminderTime },
    {
      label: "Deadline length",
      value: rules.deadlineWorkingDays === 1 ? "1 working day" : `${rules.deadlineWorkingDays} working days`,
    },
  ];
}

/** What one version changed from the version before it, said in words; empty for the first version. */
export function changedRuleLines(previous: Rules, current: Rules): string[] {
  const before = new Map(ruleRows(previous).map((row) => [row.label, row.value]));
  return ruleRows(current)
    .filter((row) => before.get(row.label) !== row.value)
    .map((row) => `${row.label} changed from ${before.get(row.label)} to ${row.value}.`);
}

/** The two fields the quick-change box on the history screen edits, named as in `Rules`. */
export type QuickChangeField = "stealLimit" | "finalSwapPercent";

const QUICK_MESSAGES: Record<QuickChangeField, string> = {
  stealLimit: "Enter a whole number from 1 to 10.",
  finalSwapPercent: "Enter a whole number from 0 to 100.",
};

function wholeIn(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

/**
 * Checks what the host typed into the quick-change box. When both values are sound, `changes` holds only the ones
 * that differ from the rules in force, so saving names exactly what the next version changes.
 */
export function parseQuickChange(
  base: Rules,
  stealLimitText: string,
  finalSwapPercentText: string,
): { errors: Partial<Record<QuickChangeField, string>>; changes: Partial<Pick<Rules, QuickChangeField>> } {
  const errors: Partial<Record<QuickChangeField, string>> = {};
  const stealLimit = wholeIn(stealLimitText, 1, 10);
  if (stealLimit === null) errors.stealLimit = QUICK_MESSAGES.stealLimit;
  const finalSwapPercent = wholeIn(finalSwapPercentText, 0, 100);
  if (finalSwapPercent === null) errors.finalSwapPercent = QUICK_MESSAGES.finalSwapPercent;
  if (Object.keys(errors).length > 0) return { errors, changes: {} };

  const changes: Partial<Pick<Rules, QuickChangeField>> = {};
  if (stealLimit !== base.stealLimit) changes.stealLimit = stealLimit!;
  if (finalSwapPercent !== base.finalSwapPercent) changes.finalSwapPercent = finalSwapPercent!;
  return { errors, changes };
}
