import { Account, type AccountStatus } from "../../domain/accounts/account.js";
import { BillingRun } from "../../domain/billing/billing-run.js";
import { Invoice, InvoiceLine } from "../../domain/billing/invoice.js";
import { Payment, type PaymentStatus } from "../../domain/billing/payment.js";
import type { ChargeKind } from "../../domain/billing/rating.js";
import { Prices, Tariff } from "../../domain/billing/tariff.js";
import type { AggregateRoot } from "../../domain/common/entity.js";
import { Device, Meter, TariffChoice } from "../../domain/metering/meter.js";
import { Reading, type ReadingKind } from "../../domain/metering/reading.js";
import type { AggregateMapping, ChildMapping, VersionedTable } from "./change-tracker.js";
import {
  accounts,
  billingRuns,
  devices,
  invoiceLines,
  invoices,
  meters,
  payments,
  readings,
  tariffChoices,
  tariffPrices,
  tariffs,
} from "./schema.js";

function mapping<A extends AggregateRoot & { state: { id: number; version: number } }>(
  entityType: string,
  table: VersionedTable,
  children: readonly ChildMapping<A>[] = [],
): AggregateMapping<A> {
  return {
    entityType,
    table,
    row: ({ state }) => {
      const { id: _id, version: _version, ...row } = state;
      return row;
    },
    children,
  };
}

export const accountMapping = mapping<Account>("Account", accounts);
export const readingMapping = mapping<Reading>("Reading", readings);
export const paymentMapping = mapping<Payment>("Payment", payments);
export const billingRunMapping = mapping<BillingRun>("BillingRun", billingRuns);

export const tariffMapping = mapping<Tariff>("Tariff", tariffs, [
  {
    entityType: "Prices",
    table: tariffPrices,
    rows: (tariff) => tariff.prices.map((prices) => ({ entity: prices, row: { tariffId: tariff.id, ...prices.state } })),
  },
]);

export const meterMapping = mapping<Meter>("Meter", meters, [
  {
    entityType: "Device",
    table: devices,
    rows: (meter) => meter.devices.map((device) => ({ entity: device, row: { meterId: meter.id, ...device.state } })),
  },
  {
    entityType: "TariffChoice",
    table: tariffChoices,
    rows: (meter) => meter.tariffs.map((choice) => ({ entity: choice, row: { meterId: meter.id, ...choice.state } })),
  },
]);

export const invoiceMapping = mapping<Invoice>("Invoice", invoices, [
  {
    entityType: "InvoiceLine",
    table: invoiceLines,
    rows: (invoice) => invoice.lines.map((line) => ({ entity: line, row: { invoiceId: invoice.id, ...line.state } })),
  },
]);

export function restoreAccount(row: typeof accounts.$inferSelect): Account {
  return Account.restore({ ...row, status: row.status as AccountStatus });
}

export function restoreReading(row: typeof readings.$inferSelect): Reading {
  return Reading.restore({ ...row, kind: row.kind as ReadingKind });
}

export function restorePayment(row: typeof payments.$inferSelect): Payment {
  return Payment.restore({ ...row, status: row.status as PaymentStatus });
}

export function restoreTariff(row: typeof tariffs.$inferSelect, prices: readonly (typeof tariffPrices.$inferSelect)[]): Tariff {
  return Tariff.restore(
    row,
    prices.map(({ id, tariffId: _tariff, ...state }) => new Prices(id, state)),
  );
}

export function restoreMeter(
  row: typeof meters.$inferSelect,
  mounted: readonly (typeof devices.$inferSelect)[],
  choices: readonly (typeof tariffChoices.$inferSelect)[],
): Meter {
  return Meter.restore(
    row,
    mounted.map(({ id, meterId: _meter, ...state }) => new Device(id, state)),
    choices.map(({ id, meterId: _meter, ...state }) => new TariffChoice(id, state)),
  );
}

export function restoreInvoice(row: typeof invoices.$inferSelect, lines: readonly (typeof invoiceLines.$inferSelect)[]): Invoice {
  return Invoice.restore(
    row,
    lines.map(({ id, invoiceId: _invoice, ...state }) => new InvoiceLine(id, { ...state, kind: state.kind as ChargeKind })),
  );
}
