import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "@/engine";
import { changedRules, formValuesFromRules, validateRulesForm, type RulesFormValues } from "./rules-form";

const valid = (): RulesFormValues => formValuesFromRules(DEFAULT_RULES);

describe("validateRulesForm", () => {
  it("accepts the defaults and means the rules they came from", () => {
    const { errors, rules } = validateRulesForm(valid());
    expect(errors).toEqual({});
    expect(rules).toEqual(DEFAULT_RULES);
  });

  it("reads an empty maximum steals per chain as no limit", () => {
    const values = { ...valid(), maxStealsPerChain: "  " };
    expect(validateRulesForm(values).rules?.maxStealsPerChain).toBeNull();
  });

  it("names every wrong field with the words shown beside it", () => {
    const { errors, rules } = validateRulesForm({
      ...valid(),
      stealLimit: "0",
      maxStealsPerChain: "1.5",
      finalSwapPercent: "101",
      timezone: "EST",
      workingDays: [],
      workingStart: "17:00",
      workingEnd: "09:00",
      reminderTime: "18:00",
      deadlineWorkingDays: "11",
    });
    expect(rules).toBeNull();
    expect(errors).toEqual({
      stealLimit: "Enter a whole number from 1 to 10.",
      maxStealsPerChain: "Enter a whole number of 1 or more, or leave it empty for no limit.",
      finalSwapPercent: "Enter a whole number from 0 to 100.",
      timezone: "Enter a timezone name such as Europe/London, America/New_York or UTC.",
      workingDays: "Choose at least one working day.",
      workingHours: "The working day must start before it ends. Use times like 09:00 to 17:00.",
      deadlineWorkingDays: "Enter a whole number from 1 to 10.",
    });
  });

  it("rejects a reminder at or after the working day's start, and times that are not HH:MM", () => {
    expect(validateRulesForm({ ...valid(), reminderTime: "09:00" }).errors.reminderTime).toBe(
      "The reminder must be before the working day starts.",
    );
    expect(validateRulesForm({ ...valid(), workingStart: "9am" }).errors.workingHours).toBeDefined();
    expect(validateRulesForm({ ...valid(), reminderTime: "25:00" }).errors.reminderTime).toBeDefined();
  });

  it("accepts real IANA timezones and sorts the working days", () => {
    const { errors, rules } = validateRulesForm({ ...valid(), timezone: "America/Vancouver", workingDays: [5, 1, 3] });
    expect(errors).toEqual({});
    expect(rules?.timezone).toBe("America/Vancouver");
    expect(rules?.workingDays).toEqual([1, 3, 5]);
  });
});

describe("changedRules", () => {
  it("is empty when nothing changed and names only what changed", () => {
    expect(changedRules(DEFAULT_RULES, DEFAULT_RULES)).toEqual({});
    const next = { ...DEFAULT_RULES, stealLimit: 2, workingHours: { start: "08:30", end: "17:00" } };
    expect(changedRules(DEFAULT_RULES, next)).toEqual({
      stealLimit: 2,
      workingHours: { start: "08:30", end: "17:00" },
    });
  });
});
