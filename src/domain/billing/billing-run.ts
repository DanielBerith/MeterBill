import { addDays, dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { lastDay, monthOf, nextMonth, type Month } from "../common/months.js";
import { sumBy } from "../common/numbers.js";
import type { Invoice } from "./invoice.js";

export interface BillingRunState {
  id: number;
  version: number;
  month: Month;
  ranOn: DateOnly;
  ranBy: string;
  invoices: number;
  estimated: number;
  total: number;
}

/** The invoices of one month for all accounts. */
export class BillingRun extends AggregateRoot {
  static readonly DaysForReadings = 4;

  readonly state: Readonly<BillingRunState>;

  private constructor(state: BillingRunState) {
    super(state.id, state.version);
    this.state = state;
  }

  static of(month: Month, invoices: readonly Invoice[], actor: string, now: Date): BillingRun {
    return new BillingRun({
      id: 0,
      version: 0,
      month,
      ranOn: dateOf(now),
      ranBy: actor,
      invoices: invoices.length,
      estimated: invoices.filter((invoice) => invoice.state.isEstimated).length,
      total: sumBy(invoices, (invoice) => invoice.state.total),
    });
  }

  static restore(state: BillingRunState): BillingRun {
    return new BillingRun(state);
  }
}

/** Months are billed in order and only once, when they are over. */
export function ensureCanBill(month: Month, lastBilled: Month | null, firstMonth: Month | null, now: Date): void {
  ensureNotBilled(month, lastBilled);
  const expected = lastBilled === null ? firstMonth : nextMonth(lastBilled);
  if (expected === null) {
    throw new BusinessRuleError("nothing_to_bill", "There are no meters to bill.");
  }
  if (month !== expected) {
    throw new BusinessRuleError("month_out_of_order", `The next month to bill is ${expected}.`);
  }
  if (month >= monthOf(dateOf(now))) {
    throw new BusinessRuleError("month_not_over", `${month} isn't over yet.`);
  }
}

export function ensureNotBilled(month: Month, lastBilled: Month | null): void {
  if (lastBilled !== null && month <= lastBilled) {
    throw new BusinessRuleError("month_billed", `${month} was already billed.`);
  }
}

/** A month is billed by itself some days after it ended, so its last readings can come in. */
export function isDue(month: Month, now: Date): boolean {
  return addDays(lastDay(month), BillingRun.DaysForReadings) < dateOf(now);
}
