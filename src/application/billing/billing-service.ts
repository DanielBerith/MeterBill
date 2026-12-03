import { z } from "zod";
import { overdueOf } from "../../domain/billing/balance.js";
import { BillingRun, ensureCanBill, isDue, type BillingRunState } from "../../domain/billing/billing-run.js";
import { Invoice, invoiceLines, type InvoiceLineState, type InvoiceState, type MeterUsage } from "../../domain/billing/invoice.js";
import { totalOf } from "../../domain/billing/rating.js";
import type { Tariff } from "../../domain/billing/tariff.js";
import { dateOf } from "../../domain/common/dates.js";
import { monthOf, nextMonth, type Month } from "../../domain/common/months.js";
import type { Meter } from "../../domain/metering/meter.js";
import type { Reading } from "../../domain/metering/reading.js";
import { estimateReading } from "../../domain/metering/usage.js";
import { accountWith } from "../accounts/account-service.js";
import { toCsv, type CsvColumns } from "../common/csv.js";
import { mapPage, type Paged } from "../common/paging.js";
import { month, object, pagingShape, parse, query } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";

const runRequest = object({ month: month() });

const runQuery = z.object(pagingShape);

const invoiceQuery = z.object({ search: query.text(), accountId: query.id(), month: query.month(), ...pagingShape });

export type BillingRunDto = Omit<BillingRunState, "version">;

export interface InvoiceDto extends Omit<InvoiceState, "version"> {
  accountCode: string;
  lines: InvoiceLineState[];
}

/** What the next invoice of an account would be with the readings so far. */
export interface InvoicePreviewDto {
  accountId: number;
  month: Month;
  isEstimated: boolean;
  total: number;
  lines: InvoiceLineState[];
}

export interface DailyCheckDto {
  billedMonths: Month[];
  overdueAccounts: { id: number; code: string; amount: number }[];
}

const MaxExported = 10_000;

const csvColumns: CsvColumns<InvoiceDto> = {
  Number: (invoice) => invoice.number,
  Account: (invoice) => invoice.accountCode,
  Month: (invoice) => invoice.month,
  Issued: (invoice) => invoice.issuedOn,
  Due: (invoice) => invoice.dueOn,
  Total: (invoice) => invoice.total,
};

export class BillingService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  runs(input: unknown): Paged<BillingRunDto> {
    const filter = parse(runQuery, input);
    return this.#uow.read((tx) => mapPage(tx.billingRuns.list(filter), runDto));
  }

  invoices(input: unknown): Paged<InvoiceDto> {
    const filter = parse(invoiceQuery, input);
    return this.#uow.read((tx) => mapPage(tx.invoices.list(filter), (invoice) => invoiceDto(tx, invoice)));
  }

  /** The invoices of a list as CSV, without pages. */
  exportInvoices(input: unknown): string {
    const filter = parse(invoiceQuery, input);
    return this.#uow.read((tx) => {
      const { items } = tx.invoices.list({ ...filter, page: 1, pageSize: MaxExported });
      const rows = items.map((invoice) => invoiceDto(tx, invoice));
      return toCsv(csvColumns, rows);
    });
  }

  invoice(id: number): InvoiceDto {
    return this.#uow.read((tx) => invoiceDto(tx, found(tx.invoices.get(id), "Invoice", id)));
  }

  preview(accountId: number): InvoicePreviewDto {
    return this.#uow.read((tx) => {
      accountWith(tx, accountId);
      const next = nextToBill(tx) ?? monthOf(dateOf(tx.now));
      const meters = tx.meters.presentIn(next, accountId);
      const { lines, isEstimated } = bill(tx, meters, next, tx.tariffs.all(), (meter) => estimate(tx, meter, next));
      return { accountId, month: next, isEstimated, total: totalOf(lines), lines };
    });
  }

  /** Bills a month for every account. Readings that are missing are estimated. */
  run(actor: string, input: unknown): Promise<BillingRunDto> {
    const request = parse(runRequest, input);
    return this.#uow.write(actor, (tx) => runDto(runBilling(tx, request.month)));
  }

  /** The daily check: bills the months that are due and flags accounts that are overdue. Running it again finds nothing new. */
  dailyCheck(actor: string): Promise<DailyCheckDto> {
    return this.#uow.write(actor, (tx) => {
      const billedMonths: Month[] = [];
      for (let next = nextToBill(tx); next !== null && isDue(next, tx.now); next = nextToBill(tx)) {
        runBilling(tx, next);
        billedMonths.push(next);
      }
      return { billedMonths, overdueAccounts: flagOverdue(tx) };
    });
  }
}

function nextToBill(tx: Tx): Month | null {
  const last = tx.billingRuns.lastMonth();
  return last === null ? firstMonth(tx) : nextMonth(last);
}

function firstMonth(tx: Tx): Month | null {
  const installedOn = tx.meters.firstInstallation();
  return installedOn === null ? null : monthOf(installedOn);
}

function runBilling(tx: Tx, billed: Month): BillingRun {
  ensureCanBill(billed, tx.billingRuns.lastMonth(), firstMonth(tx), tx.now);
  const tariffs = tx.tariffs.all();
  const invoices: Invoice[] = [];
  let sequence = tx.invoices.count();
  for (const [accountId, meters] of Map.groupBy(tx.meters.presentIn(billed), (meter) => meter.state.accountId)) {
    const { lines, isEstimated } = bill(tx, meters, billed, tariffs, (meter) => tx.readings.add(estimate(tx, meter, billed)));
    sequence += 1;
    const invoice = Invoice.issue(sequence, accountWith(tx, accountId), billed, lines, isEstimated, tx.now);
    invoices.push(tx.invoices.add(invoice));
  }
  const run = tx.billingRuns.add(BillingRun.of(billed, invoices, tx.actor, tx.now));
  tx.save();
  return run;
}

/** The invoice lines for the meters of one account. <missing> gives the reading of a meter that has none. */
function bill(
  tx: Tx,
  meters: readonly Meter[],
  billed: Month,
  tariffs: ReadonlyMap<number, Tariff>,
  missing: (meter: Meter) => Reading,
): { lines: InvoiceLineState[]; isEstimated: boolean } {
  const usages = meters.map((meter): MeterUsage => {
    const readings = tx.readings.ofMeter(meter.id);
    return {
      meter,
      reading: readings.find((reading) => reading.state.month === billed) ?? missing(meter),
      corrected: readings.filter((reading) => reading.state.correctedIn === billed),
    };
  });
  return {
    lines: usages.flatMap((usage) => invoiceLines(usage, billed, tariffs)),
    isEstimated: usages.some(({ reading }) => reading.state.kind === "Estimated"),
  };
}

function estimate(tx: Tx, meter: Meter, billed: Month): Reading {
  return estimateReading(meter, tx.readings.ofMeter(meter.id), billed, tx.actor, tx.now);
}

function flagOverdue(tx: Tx): DailyCheckDto["overdueAccounts"] {
  const totals = tx.accounts.totals(dateOf(tx.now));
  const late = [...totals].filter(([, account]) => overdueOf(account) > 0).map(([id]) => accountWith(tx, id));
  const flagged = tx.accounts.overdue();
  const changed = late.filter((account) => !flagged.includes(account));
  const amountOf = (id: number) => overdueOf(totals.get(id) ?? { invoiced: 0, due: 0, paid: 0 });
  for (const account of [...changed, ...flagged]) {
    account.setOverdue(amountOf(account.id), tx.now);
  }
  return changed.map(({ id, code }) => ({ id, code, amount: amountOf(id) }));
}

function runDto(run: BillingRun): BillingRunDto {
  const { version: _version, ...state } = run.state;
  return { ...state, id: run.id };
}

function invoiceDto(tx: Tx, invoice: Invoice): InvoiceDto {
  const { version: _version, ...state } = invoice.state;
  return {
    ...state,
    id: invoice.id,
    accountCode: accountWith(tx, state.accountId).code,
    lines: invoice.lines.map((line) => line.state),
  };
}
