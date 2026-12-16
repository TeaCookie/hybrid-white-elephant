import type { Rules, Weekday } from "@/engine";

/** The fields of the rules form that can be wrong, named as in `Rules` (working hours cover both time boxes). */
export type RulesField =
  | "stealLimit"
  | "maxStealsPerChain"
  | "finalSwapPercent"
  | "timezone"
  | "workingDays"
  | "workingHours"
  | "reminderTime"
  | "deadlineWorkingDays";

/** What the host typed, before it is checked: numbers stay text so a mistake can be shown as typed. */
export type RulesFormValues = {
  stealLimit: string;
  immediateStealBack: boolean;
  repeatStealFromSamePerson: boolean;
  /** Empty means no limit. */
  maxStealsPerChain: string;
  finalSwapPercent: string;
  timezone: string;
  workingDays: Weekday[];
  workingStart: string;
  workingEnd: string;
  reminderTime: string;
  deadlineWorkingDays: string;
};

/** The form filled in from the rules in force now. */
export function formValuesFromRules(rules: Rules): RulesFormValues {
  return {
    stealLimit: String(rules.stealLimit),
    immediateStealBack: rules.immediateStealBack,
    repeatStealFromSamePerson: rules.repeatStealFromSamePerson,
    maxStealsPerChain: rules.maxStealsPerChain === null ? "" : String(rules.maxStealsPerChain),
    finalSwapPercent: String(rules.finalSwapPercent),
    timezone: rules.timezone,
    workingDays: [...rules.workingDays],
    workingStart: rules.workingHours.start,
    workingEnd: rules.workingHours.end,
    reminderTime: rules.reminderTime,
    deadlineWorkingDays: String(rules.deadlineWorkingDays),
  };
}

const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const IANA_ZONE = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/;

/** The same checks the engine makes in `validateRules`, said per field so each can be explained beside its box. */
export const RULES_FIELD_MESSAGES: Record<RulesField, string> = {
  stealLimit: "Enter a whole number from 1 to 10.",
  maxStealsPerChain: "Enter a whole number of 1 or more, or leave it empty for no limit.",
  finalSwapPercent: "Enter a whole number from 0 to 100.",
  timezone: "Enter a timezone name such as Europe/London, America/New_York or UTC.",
  workingDays: "Choose at least one working day.",
  workingHours: "The working day must start before it ends. Use times like 09:00 to 17:00.",
  reminderTime: "The reminder must be before the working day starts.",
  deadlineWorkingDays: "Enter a whole number from 1 to 10.",
};

function wholeIn(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

function isTimezone(value: string): boolean {
  const zone = value.trim();
  if (zone !== "UTC" && !IANA_ZONE.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks what the host typed and, when it is all sound, the rules it means. `rules` is null while any field
 * has an error, and every wrong field is named at once.
 */
export function validateRulesForm(values: RulesFormValues): {
  errors: Partial<Record<RulesField, string>>;
  rules: Rules | null;
} {
  const errors: Partial<Record<RulesField, string>> = {};
  const fail = (field: RulesField) => {
    errors[field] = RULES_FIELD_MESSAGES[field];
  };

  const stealLimit = wholeIn(values.stealLimit, 1, 10);
  if (stealLimit === null) fail("stealLimit");

  const maxSteals = values.maxStealsPerChain.trim() === "" ? null : wholeIn(values.maxStealsPerChain, 1, Number.MAX_SAFE_INTEGER);
  if (values.maxStealsPerChain.trim() !== "" && maxSteals === null) fail("maxStealsPerChain");

  const finalSwapPercent = wholeIn(values.finalSwapPercent, 0, 100);
  if (finalSwapPercent === null) fail("finalSwapPercent");

  const timezone = values.timezone.trim();
  if (!isTimezone(timezone)) fail("timezone");

  const workingDays = [...new Set(values.workingDays)].sort((a, b) => a - b);
  if (workingDays.length === 0 || workingDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) fail("workingDays");

  const start = values.workingStart.trim();
  const end = values.workingEnd.trim();
  if (!TIME_OF_DAY.test(start) || !TIME_OF_DAY.test(end) || start >= end) fail("workingHours");

  const reminderTime = values.reminderTime.trim();
  if (!TIME_OF_DAY.test(reminderTime) || (!errors.workingHours && reminderTime >= start)) fail("reminderTime");

  const deadlineWorkingDays = wholeIn(values.deadlineWorkingDays, 1, 10);
  if (deadlineWorkingDays === null) fail("deadlineWorkingDays");

  if (Object.keys(errors).length > 0) return { errors, rules: null };
  return {
    errors,
    rules: {
      stealLimit: stealLimit!,
      immediateStealBack: values.immediateStealBack,
      repeatStealFromSamePerson: values.repeatStealFromSamePerson,
      maxStealsPerChain: maxSteals,
      finalSwapPercent: finalSwapPercent!,
      timezone,
      workingDays,
      workingHours: { start, end },
      reminderTime,
      deadlineWorkingDays: deadlineWorkingDays!,
    },
  };
}

/** Only the rules that changed, so saving names exactly what the next version changes. */
export function changedRules(base: Rules, next: Rules): Partial<Rules> {
  const changes: Partial<Rules> = {};
  if (base.stealLimit !== next.stealLimit) changes.stealLimit = next.stealLimit;
  if (base.immediateStealBack !== next.immediateStealBack) changes.immediateStealBack = next.immediateStealBack;
  if (base.repeatStealFromSamePerson !== next.repeatStealFromSamePerson) {
    changes.repeatStealFromSamePerson = next.repeatStealFromSamePerson;
  }
  if (base.maxStealsPerChain !== next.maxStealsPerChain) changes.maxStealsPerChain = next.maxStealsPerChain;
  if (base.finalSwapPercent !== next.finalSwapPercent) changes.finalSwapPercent = next.finalSwapPercent;
  if (base.timezone !== next.timezone) changes.timezone = next.timezone;
  if (base.workingDays.join(",") !== next.workingDays.join(",")) changes.workingDays = [...next.workingDays];
  if (base.workingHours.start !== next.workingHours.start || base.workingHours.end !== next.workingHours.end) {
    changes.workingHours = { ...next.workingHours };
  }
  if (base.reminderTime !== next.reminderTime) changes.reminderTime = next.reminderTime;
  if (base.deadlineWorkingDays !== next.deadlineWorkingDays) changes.deadlineWorkingDays = next.deadlineWorkingDays;
  return changes;
}

/** Where a refusal from the rules endpoint belongs: beside its field, when it has one. */
export const RULES_ERROR_FIELDS: Partial<Record<string, RulesField>> = {
  "invalid-steal-limit": "stealLimit",
  "invalid-max-steals-per-chain": "maxStealsPerChain",
  "invalid-final-swap-percent": "finalSwapPercent",
  "invalid-timezone": "timezone",
  "invalid-working-days": "workingDays",
  "invalid-working-hours": "workingHours",
  "invalid-reminder-time": "reminderTime",
  "invalid-deadline-length": "deadlineWorkingDays",
  "final-swap-frozen": "finalSwapPercent",
};
