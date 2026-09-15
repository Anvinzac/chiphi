import { describe, expect, it } from "vitest";
import { getPeriodOffsetForDate } from "./expensePeriod";
import { addAccountingPeriods, spanDueDates } from "./expenseSpan";

function periodOf(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return getPeriodOffsetForDate(new Date(y, m - 1, d));
}

describe("addAccountingPeriods", () => {
  it("puts Jul 3 + Aug 3 collision dates into distinct kỳ", () => {
    // Calendar months would keep Jul 3 and Aug 3 in the same kỳ (-1).
    const first = "2026-07-03";
    const second = addAccountingPeriods(first, 1);
    const third = addAccountingPeriods(first, 2);
    expect(periodOf(first)).toBe(-1);
    expect(periodOf(second)).toBe(0);
    expect(periodOf(third)).toBe(1);
    expect(new Set([periodOf(first), periodOf(second), periodOf(third)]).size).toBe(3);
  });

  it("advances from past kỳ end without skipping the next kỳ", () => {
    // Calendar Aug 4 → Sep 4 skipped period 0; accounting keeps day-offset clamped.
    const first = "2026-08-04";
    const second = addAccountingPeriods(first, 1);
    expect(periodOf(first)).toBe(-1);
    expect(periodOf(second)).toBe(0);
  });

  it("spanDueDates yields one date per kỳ for a 3-way split", () => {
    const dates = spanDueDates("2026-07-03", 3);
    expect(dates).toHaveLength(3);
    const periods = dates.map(periodOf);
    expect(periods).toEqual([-1, 0, 1]);
  });
});
