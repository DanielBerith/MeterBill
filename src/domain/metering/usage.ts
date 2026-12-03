import { dateOf } from "../common/dates.js";
import { BusinessRuleError } from "../common/errors.js";
import { lastDay, monthOf, nextMonth, type Month } from "../common/months.js";
import { round, sumBy } from "../common/numbers.js";
import { firstMonthOf, UsageDecimals, type Meter } from "./meter.js";
import { Reading } from "./reading.js";

/** The months that count for the average. */
const AverageMonths = 12;
/** The months needed to tell what is usual. */
const UsualMonths = 3;
const HighFactor = 2;
const LowFactor = 0.25;

/** The usage per day in the last months of which the real usage is known. */
export function averagePerDay(meter: Meter, readings: readonly Reading[]): number {
  const known = readings.filter((reading) => reading.state.kind !== "Estimated").slice(-AverageMonths);
  const days = sumBy(known, (reading) => meter.daysIn(reading.state.month));
  return days === 0 ? 0 : sumBy(known, (reading) => reading.state.usage, UsageDecimals) / days;
}

/** More than twice the average, or less than a quarter of it. */
export function isUnusualUsage(usagePerDay: number, average: number): boolean {
  return usagePerDay > average * HighFactor || usagePerDay < average * LowFactor;
}

/** Divides usage over months by the days the meter was there. The last month gets what is left after rounding. */
export function spreadUsage(usage: number, meter: Meter, months: readonly Month[]): number[] {
  const days = sumBy(months, (month) => meter.daysIn(month));
  let left = usage;
  return months.map((month, i) => {
    const part = i === months.length - 1 ? left : round((usage * meter.daysIn(month)) / days, UsageDecimals);
    left = round(left - part, UsageDecimals);
    return part;
  });
}

/** Everything used at the last actual reading. */
export function lastActualTotal(readings: readonly Reading[]): number {
  return readings.findLast((reading) => reading.state.kind === "Actual")?.state.total ?? 0;
}

/** The month for which the next reading of a meter is. */
export function nextReadingMonth(meter: Meter, readings: readonly Reading[]): Month {
  const last = readings.at(-1);
  return last ? nextMonth(last.state.month) : firstMonthOf(meter);
}

/**
 * Records what the meter showed at the end of a month. Estimates since the last actual reading are corrected: the real
 * usage is divided over their months. <readings> are all earlier ones, the first month first.
 */
export function recordReading(meter: Meter, readings: readonly Reading[], month: Month, value: number, actor: string, now: Date): Reading {
  if (month > monthOf(dateOf(now))) {
    throw new BusinessRuleError("month_in_future", `${month} is still to come.`);
  }
  if (meter.daysIn(month) === 0) {
    throw new BusinessRuleError("meter_not_present", `Meter ${meter.code} wasn't there in ${month}.`);
  }
  const last = readings.at(-1);
  const existing = last?.state.month === month ? last : undefined;
  const earlier = existing ? readings.slice(0, -1) : readings;
  const expected = nextReadingMonth(meter, earlier);
  if (month !== expected) {
    throw new BusinessRuleError("month_out_of_order", `The next reading of meter ${meter.code} is for ${expected}.`);
  }
  const lastActual = earlier.findLastIndex((reading) => reading.state.kind === "Actual");
  const lastTotal = lastActualTotal(earlier);
  const total = meter.checkedTotal(value, lastTotal, lastDay(month));
  const estimates = earlier.slice(lastActual + 1);
  const parts = spreadUsage(round(total - lastTotal, UsageDecimals), meter, [...estimates.map((reading) => reading.state.month), month]);
  let running = lastTotal;
  estimates.forEach((reading, i) => {
    const part = parts[i] ?? 0;
    running = round(running + part, UsageDecimals);
    reading.correct(part, running, meter.valueAt(running), month);
  });
  const usage = parts.at(-1) ?? 0;
  const usual = earlier.slice(0, lastActual + 1);
  const isUnusual = usual.length >= UsualMonths && isUnusualUsage(usage / meter.daysIn(month), averagePerDay(meter, usual));
  const measured = { value, total, usage, isUnusual };
  if (existing) {
    existing.revise(meter, measured, actor, now);
    return existing;
  }
  return Reading.actual(meter, month, measured, actor, now);
}

/** Estimates a missing reading from the average usage, within what the device of that month counted. */
export function estimateReading(meter: Meter, readings: readonly Reading[], month: Month, actor: string, now: Date): Reading {
  const lastTotal = readings.at(-1)?.state.total ?? 0;
  const expected = Math.round(averagePerDay(meter, readings) * meter.daysIn(month));
  const { from, to } = meter.deviceOn(lastDay(month));
  const total = Math.max(lastTotal, from, Math.min(round(lastTotal + expected, UsageDecimals), to));
  return Reading.estimate(meter, month, round(total - lastTotal, UsageDecimals), total, actor, now);
}
