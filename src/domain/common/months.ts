import { addDays, addMonths, type DateOnly } from "./dates.js";

/** A calendar month written yyyy-MM. Compares correctly as a string. */
export type Month = string;

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonth(value: string): value is Month {
  return monthPattern.test(value);
}

export function monthOf(date: DateOnly): Month {
  return date.slice(0, 7);
}

export function firstDay(month: Month): DateOnly {
  return `${month}-01`;
}

export function lastDay(month: Month): DateOnly {
  return addDays(firstDay(nextMonth(month)), -1);
}

export function shiftMonth(month: Month, months: number): Month {
  return monthOf(addMonths(firstDay(month), months));
}

export function nextMonth(month: Month): Month {
  return shiftMonth(month, 1);
}
