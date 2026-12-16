import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, type Rules } from "@/engine";
import { changedRuleLines, formatWorkingDays, parseQuickChange, ruleRows } from "./rule-history";

const rules = (patch: Partial<Rules>): Rules => ({ ...DEFAULT_RULES, ...patch });

describe("ruleRows", () => {
  it("says every value of a version in plain words", () => {
    expect(ruleRows(rules({ maxStealsPerChain: 4, finalSwapPercent: 25, deadlineWorkingDays: 2 }))).toEqual([
      { label: "Steal limit", value: "3" },
      { label: "Immediate steal-back", value: "Not allowed" },
      { label: "Stealing from the same person twice in a row", value: "Not allowed" },
      { label: "Maximum steals per chain", value: "4" },
      { label: "Final swap percentage", value: "25%" },
      { label: "Timezone", value: "UTC" },
      { label: "Working days", value: "Monday, Tuesday, Wednesday, Thursday, Friday" },
      { label: "Working hours", value: "09:00 to 17:00" },
      { label: "Reminder time", value: "08:00" },
      { label: "Deadline length", value: "2 working days" },
    ]);
  });

  it("reads an allowed toggle, no chain limit, and a single deadline day plainly", () => {
    const rows = new Map(ruleRows(rules({ immediateStealBack: true, deadlineWorkingDays: 1 })).map((r) => [r.label, r.value]));
    expect(rows.get("Immediate steal-back")).toBe("Allowed");
    expect(rows.get("Maximum steals per chain")).toBe("No limit");
    expect(rows.get("Deadline length")).toBe("1 working day");
  });
});

describe("formatWorkingDays", () => {
  it("names the days in order", () => {
    expect(formatWorkingDays([5, 0])).toBe("Friday, Sunday");
    expect(formatWorkingDays([])).toBe("");
  });
});

describe("changedRuleLines", () => {
  it("names only what changed, with the old and new values", () => {
    expect(changedRuleLines(rules({}), rules({ stealLimit: 2, timezone: "Europe/London" }))).toEqual([
      "Steal limit changed from 3 to 2.",
      "Timezone changed from UTC to Europe/London.",
    ]);
  });

  it("is empty when nothing changed", () => {
    expect(changedRuleLines(rules({}), rules({}))).toEqual([]);
  });
});

describe("parseQuickChange", () => {
  it("keeps only the values that differ from the rules in force", () => {
    expect(parseQuickChange(rules({ stealLimit: 3, finalSwapPercent: 0 }), "2", "0")).toEqual({
      errors: {},
      changes: { stealLimit: 2 },
    });
    expect(parseQuickChange(rules({}), "3", "0")).toEqual({ errors: {}, changes: {} });
  });

  it("explains each wrong value beside its field and changes nothing", () => {
    expect(parseQuickChange(rules({}), "0", "101")).toEqual({
      errors: {
        stealLimit: "Enter a whole number from 1 to 10.",
        finalSwapPercent: "Enter a whole number from 0 to 100.",
      },
      changes: {},
    });
    expect(parseQuickChange(rules({}), "two", "12.5").errors).toEqual({
      stealLimit: "Enter a whole number from 1 to 10.",
      finalSwapPercent: "Enter a whole number from 0 to 100.",
    });
  });
});
