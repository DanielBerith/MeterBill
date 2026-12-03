import type { DateOnly } from "../common/dates.js";
import { round } from "../common/numbers.js";
import type { InvoiceState } from "./invoice.js";
import type { PaymentState } from "./payment.js";

/** What was invoiced and paid on an account. */
export interface AccountTotals {
  invoiced: number;
  /** Invoices of which the due date has passed, and credits. */
  due: number;
  paid: number;
}

/** What the account owes. It is negative when there is money left. */
export function balanceOf({ invoiced, paid }: AccountTotals): number {
  return round(invoiced - paid);
}

/** Payments count for the oldest invoices first, so this is what is missing for the ones that are due. */
export function overdueOf({ due, paid }: AccountTotals): number {
  return Math.max(0, round(due - paid));
}

export interface StatementLine {
  date: DateOnly;
  description: string;
  amount: number;
  balance: number;
}

export interface Statement {
  opening: number;
  lines: StatementLine[];
  closing: number;
}

/** Invoices and payments in order, with the balance after each. */
export function statementOf(invoices: readonly InvoiceState[], payments: readonly PaymentState[], from: DateOnly, to: DateOnly): Statement {
  const entries = [
    ...invoices.map(({ issuedOn, number, month, total }) => ({ date: issuedOn, description: `${number} for ${month}`, amount: total })),
    ...payments
      .filter((payment) => payment.status === "Received")
      .map(({ receivedOn, reference, amount }) => ({
        date: receivedOn,
        description: reference === null ? "Payment" : `Payment ${reference}`,
        amount: -amount,
      })),
  ].toSorted((a, b) => a.date.localeCompare(b.date));
  const opening = round(entries.filter((entry) => entry.date < from).reduce((total, entry) => total + entry.amount, 0));
  let balance = opening;
  const lines = entries
    .filter((entry) => entry.date >= from && entry.date <= to)
    .map((entry) => {
      balance = round(balance + entry.amount);
      return { ...entry, balance };
    });
  return { opening, lines, closing: balance };
}
