import { expect } from "vitest";
import { Account } from "../../../src/domain/accounts/account.js";
import { Tariff, type UsageBlock } from "../../../src/domain/billing/tariff.js";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import type { Month } from "../../../src/domain/common/months.js";
import { Meter } from "../../../src/domain/metering/meter.js";
import type { Reading } from "../../../src/domain/metering/reading.js";
import { estimateReading, recordReading } from "../../../src/domain/metering/usage.js";

/** Monday 14 December 2026, 09:00 UTC. */
export const Now = new Date("2026-12-14T09:00:00Z");
export const [Power, NightPower] = [3, 4];

export function on(date: string): Date {
  return new Date(`${date}T09:00:00Z`);
}

export function account(): Account {
  const opened = Account.open("AC-1", "Account 001", on("2026-01-01"));
  opened.assignId(5);
  return opened;
}

/** A meter that showed 1,000 when it was installed. */
export function meter(installedOn = "2026-01-01"): Meter {
  const device = { serial: "SN-1", startValue: 1_000, installedOn };
  const installed = Meter.install("P-1", account(), device, Power, Now);
  installed.assignId(7);
  return installed;
}

export const Blocks: UsageBlock[] = [
  { upTo: 100, price: 0.2 },
  { upTo: 300, price: 0.3 },
  { upTo: null, price: 0.5 },
];

export function tariff(id = Power, monthlyCharge = 31): Tariff {
  const created = Tariff.create(`POWER-${id}`, "Electricity", "kWh", { from: "2025-01-01", monthlyCharge, blocks: Blocks });
  created.assignId(id);
  return created;
}

export function tariffs(...created: Tariff[]): ReadonlyMap<number, Tariff> {
  return new Map(created.map((one) => [one.id, one]));
}

/** Records values for the months from January 2026 on. A month without a value is estimated. */
export function history(of: Meter, ...values: (number | null)[]): Reading[] {
  const readings: Reading[] = [];
  values.forEach((value, i) => {
    const month: Month = `2026-${String(i + 1).padStart(2, "0")}`;
    readings.push(value === null ? estimateReading(of, readings, month, "user1", Now) : record(of, readings, month, value));
  });
  return readings;
}

export function record(of: Meter, readings: readonly Reading[], month: Month, value: number): Reading {
  return recordReading(of, readings, month, value, "user1", Now);
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
