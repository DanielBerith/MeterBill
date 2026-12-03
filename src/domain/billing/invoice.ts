import { addDays, dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import type { Month } from "../common/months.js";
import { round } from "../common/numbers.js";
import type { Account } from "../accounts/account.js";
import { UsageDecimals, type Meter } from "../metering/meter.js";
import type { Reading } from "../metering/reading.js";
import { chargesFor, ratePeriods, totalOf, type Charge } from "./rating.js";
import type { Tariff } from "./tariff.js";

export interface InvoiceLineState extends Charge {
  meterId: number;
}

export class InvoiceLine extends Entity {
  readonly state: Readonly<InvoiceLineState>;

  constructor(id: number, state: InvoiceLineState) {
    super(id);
    this.state = state;
  }
}

export interface InvoiceState {
  id: number;
  version: number;
  number: string;
  accountId: number;
  month: Month;
  issuedOn: DateOnly;
  dueOn: DateOnly;
  total: number;
  isEstimated: boolean;
}

/** A meter with its reading for the month, and the earlier ones that this reading corrected. */
export interface MeterUsage {
  meter: Meter;
  reading: Reading;
  corrected: readonly Reading[];
}

export interface InvoiceIssued extends DomainEvent {
  readonly type: "InvoiceIssued";
  readonly invoiceId: number;
  readonly invoiceNumber: string;
  readonly accountCode: string;
  readonly month: Month;
  readonly total: number;
}

export class Invoice extends AggregateRoot {
  static readonly DaysToPay = 21;

  readonly state: Readonly<InvoiceState>;
  readonly lines: readonly InvoiceLine[];

  private constructor(state: InvoiceState, lines: readonly InvoiceLine[]) {
    super(state.id, state.version);
    this.state = state;
    this.lines = lines;
  }

  static issue(
    sequence: number,
    account: Account,
    month: Month,
    lines: readonly InvoiceLineState[],
    isEstimated: boolean,
    now: Date,
  ): Invoice {
    const issuedOn = dateOf(now);
    const number = `INV-${String(sequence).padStart(6, "0")}`;
    const total = totalOf(lines);
    const invoice = new Invoice(
      {
        id: 0,
        version: 0,
        number,
        accountId: account.id,
        month,
        issuedOn,
        dueOn: addDays(issuedOn, Invoice.DaysToPay),
        total,
        isEstimated,
      },
      lines.map((line) => new InvoiceLine(0, line)),
    );
    invoice.raise((): InvoiceIssued => ({
      type: "InvoiceIssued",
      occurredAt: now,
      invoiceId: invoice.id,
      invoiceNumber: number,
      accountCode: account.code,
      month,
      total,
    }));
    return invoice;
  }

  static restore(state: InvoiceState, lines: readonly InvoiceLine[]): Invoice {
    return new Invoice(state, lines);
  }
}

/** What a meter adds to the invoice of a month. */
export function invoiceLines(
  { meter, reading, corrected }: MeterUsage,
  month: Month,
  tariffs: ReadonlyMap<number, Tariff>,
): InvoiceLineState[] {
  const charges = [
    ...chargesFor(reading.state.usage, month, ratePeriods(meter, month, tariffs)),
    ...corrected.map((earlier) => correctionOf(meter, earlier, tariffs)),
  ];
  return charges.map((charge) => ({ meterId: meter.id, ...charge }));
}

/** The difference between what an estimated month cost and what it should have cost. */
function correctionOf(meter: Meter, { state }: Reading, tariffs: ReadonlyMap<number, Tariff>): Charge {
  const { month, usage } = state;
  const estimated = state.estimatedUsage ?? usage;
  const periods = ratePeriods(meter, month, tariffs);
  const cost = (units: number) => totalOf(chargesFor(units, month, periods));
  return {
    kind: "Correction",
    description: `Correction for ${month}: ${usage} instead of ${estimated}`,
    quantity: round(usage - estimated, UsageDecimals),
    price: null,
    amount: round(cost(usage) - cost(estimated)),
  };
}
