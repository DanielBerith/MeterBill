import { daysBetween, eachDay, type DateOnly } from "../common/dates.js";
import { firstDay, lastDay, type Month } from "../common/months.js";
import { round, sumBy } from "../common/numbers.js";
import { UsageDecimals, type Meter } from "../metering/meter.js";
import type { Prices, PricesState, Tariff } from "./tariff.js";

/** Days in a row with the same prices. */
export interface RatePeriod {
  from: DateOnly;
  to: DateOnly;
  days: number;
  prices: PricesState;
}

export const ChargeKinds = ["Fixed", "Usage", "Correction"] as const;
export type ChargeKind = (typeof ChargeKinds)[number];

export interface Charge {
  kind: ChargeKind;
  description: string;
  quantity: number;
  price: number | null;
  amount: number;
}

/** Splits a month where the prices change, because the tariff got new ones or the meter another tariff. */
export function ratePeriods(meter: Meter, month: Month, tariffs: ReadonlyMap<number, Tariff>): RatePeriod[] {
  const active = meter.periodIn(month);
  const periods: (RatePeriod & { source: Prices })[] = [];
  for (const day of active ? eachDay(active.from, active.to) : []) {
    const source = tariffs.get(meter.tariffOn(day) ?? 0)?.pricesOn(day);
    const last = periods.at(-1);
    if (last && last.source === source) {
      last.to = day;
      last.days += 1;
    } else if (source) {
      periods.push({ from: day, to: day, days: 1, prices: source.state, source });
    }
  }
  return periods.map(({ source: _source, ...period }) => period);
}

/**
 * The fixed charge and a charge per usage block. Usage is divided over the periods by their days, and the fixed charge
 * and the limits of the blocks count for the part of the month that a period takes.
 */
export function chargesFor(usage: number, month: Month, periods: readonly RatePeriod[]): Charge[] {
  const daysInMonth = daysBetween(firstDay(month), lastDay(month)) + 1;
  const days = sumBy(periods, (period) => period.days);
  let left = usage;
  return periods.flatMap((period, i) => {
    const part = period.days / daysInMonth;
    const own = i === periods.length - 1 ? left : round((usage * period.days) / days, UsageDecimals);
    left = round(left - own, UsageDecimals);
    const label = periods.length === 1 && part === 1 ? month : `${period.from} to ${period.to}`;
    return [fixedCharge(period.prices.monthlyCharge, part, label), ...usageCharges(own, part, period.prices, label)];
  });
}

export function totalOf(charges: readonly Charge[]): number {
  return sumBy(charges, (charge) => charge.amount);
}

function fixedCharge(monthlyCharge: number, part: number, label: string): Charge {
  return {
    kind: "Fixed",
    description: `Fixed charge, ${label}`,
    quantity: round(part, 4),
    price: monthlyCharge,
    amount: round(monthlyCharge * part),
  };
}

function usageCharges(usage: number, part: number, { blocks }: PricesState, label: string): Charge[] {
  const charges: Charge[] = [];
  let from = 0;
  for (const { upTo, price } of blocks) {
    const to = upTo === null ? Infinity : round(upTo * part, UsageDecimals);
    const quantity = round(Math.min(usage, to) - from, UsageDecimals);
    if (quantity > 0) {
      const range = upTo !== null ? ` ${from} to ${to}` : from > 0 ? ` above ${from}` : "";
      charges.push({ kind: "Usage", description: `Usage${range}, ${label}`, quantity, price, amount: round(quantity * price) });
    }
    from = to;
  }
  return charges;
}
