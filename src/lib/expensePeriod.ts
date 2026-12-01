import { addDays, differenceInCalendarDays, format } from "date-fns";

/**
 * Accounting periods (kỳ). Most kỳ are 30 consecutive days, but some are
 * irregular (extra off-days etc.), so the known kỳ are listed explicitly.
 * After the last listed kỳ, periods continue in 30-day chunks; before the
 * first one, they step backward in 30-day chunks.
 *
 * Offset 0 = Aug 5 – Sep 3, 2026.
 */
const KNOWN_PERIODS: { offset: number; start: Date; end: Date }[] = [
  { offset: -1, start: new Date(2026, 6, 3), end: new Date(2026, 7, 4) }, // Jul 3 – Aug 4 (33 days)
  { offset: 0, start: new Date(2026, 7, 5), end: new Date(2026, 8, 3) }, // Aug 5 – Sep 3
  { offset: 1, start: new Date(2026, 8, 4), end: new Date(2026, 9, 3) }, // Sep 4 – Oct 3
  { offset: 2, start: new Date(2026, 9, 4), end: new Date(2026, 10, 2) }, // Oct 4 – Nov 2
  { offset: 3, start: new Date(2026, 10, 3), end: new Date(2026, 11, 3) }, // Nov 3 – Dec 3 (31 days: extra off-day)
];

export const PERIOD_ZERO_START = KNOWN_PERIODS[1].start;
export const PERIOD_ZERO_END = KNOWN_PERIODS[1].end;
export const PERIOD_PREV_START = KNOWN_PERIODS[0].start;
export const PERIOD_PREV_END = KNOWN_PERIODS[0].end;
export const PERIOD_LENGTH_DAYS = 30;

const FIRST_KNOWN = KNOWN_PERIODS[0];
const LAST_KNOWN = KNOWN_PERIODS[KNOWN_PERIODS.length - 1];
const dayKey = (d: Date) => format(d, "yyyy-MM-dd");

export function getPeriodBounds(offset: number) {
  const known = KNOWN_PERIODS.find((p) => p.offset === offset);
  if (known) return { start: known.start, end: known.end };
  if (offset > LAST_KNOWN.offset) {
    const start = addDays(LAST_KNOWN.end, 1 + (offset - LAST_KNOWN.offset - 1) * PERIOD_LENGTH_DAYS);
    return { start, end: addDays(start, PERIOD_LENGTH_DAYS - 1) };
  }
  // offset before the first known kỳ: step backward in 30-day chunks
  const start = addDays(FIRST_KNOWN.start, (offset - FIRST_KNOWN.offset) * PERIOD_LENGTH_DAYS);
  return { start, end: addDays(start, PERIOD_LENGTH_DAYS - 1) };
}

export function getPeriodOffsetForDate(date: Date) {
  const key = dayKey(date);
  const known = KNOWN_PERIODS.find((p) => key >= dayKey(p.start) && key <= dayKey(p.end));
  if (known) return known.offset;
  if (key > dayKey(LAST_KNOWN.end)) {
    return (
      LAST_KNOWN.offset +
      1 +
      Math.floor(differenceInCalendarDays(date, addDays(LAST_KNOWN.end, 1)) / PERIOD_LENGTH_DAYS)
    );
  }
  return FIRST_KNOWN.offset + Math.floor(differenceInCalendarDays(date, FIRST_KNOWN.start) / PERIOD_LENGTH_DAYS);
}
