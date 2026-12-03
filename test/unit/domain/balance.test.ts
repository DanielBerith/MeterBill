import { describe, expect, it } from "vitest";
import { balanceOf, overdueOf, statementOf } from "../../../src/domain/billing/balance.js";
import type { InvoiceState } from "../../../src/domain/billing/invoice.js";
import { Payment } from "../../../src/domain/billing/payment.js";
import { brokenRule, Now } from "../support/test-data.js";

function invoice(number: string, month: string, issuedOn: string, total: number): InvoiceState {
  return { id: 1, version: 1, number, accountId: 5, month, issuedOn, dueOn: issuedOn, total, isEstimated: false };
}

function payment(amount: number, receivedOn: string, reference: string | null = null): Payment {
  return Payment.receive(5, { amount, receivedOn, reference }, "user1", Now);
}

describe("the balance of an account", () => {
  it.each([
    [{ invoiced: 100.1, due: 60, paid: 20.2 }, 79.9, 39.8],
    [{ invoiced: 100, due: 60, paid: 70 }, 30, 0],
    [{ invoiced: 100, due: 100, paid: 150 }, -50, 0],
    [{ invoiced: 0, due: 0, paid: 0 }, 0, 0],
  ])("for %o is %d, of which %d is overdue", (totals, balance, overdue) => {
    expect([balanceOf(totals), overdueOf(totals)]).toEqual([balance, overdue]);
  });

  it("runs through a statement", () => {
    const reversed = payment(500, "2026-03-20");
    reversed.reverse("Returned by the bank");
    const invoices = [invoice("INV-1", "2026-01", "2026-02-05", 80.5), invoice("INV-2", "2026-02", "2026-03-05", 60)];
    const payments = [payment(50, "2026-02-10"), payment(100, "2026-03-15", "T-1"), reversed].map((one) => one.state);
    expect(statementOf(invoices, payments, "2026-03-01", "2026-03-31")).toEqual({
      opening: 30.5,
      lines: [
        { date: "2026-03-05", description: "INV-2 for 2026-02", amount: 60, balance: 90.5 },
        { date: "2026-03-15", description: "Payment T-1", amount: -100, balance: -9.5 },
      ],
      closing: -9.5,
    });
  });
});

describe("a payment", () => {
  it("is reversed once, with a reason", () => {
    const received = payment(50, "2026-12-14");
    expect(brokenRule(() => received.reverse(" "))).toBe("required");
    received.reverse("Returned by the bank");
    expect(received.state).toMatchObject({ status: "Reversed", reverseReason: "Returned by the bank" });
    expect(() => received.reverse("Again")).toThrow("Payment cannot move from Reversed to Reversed.");
  });

  it("has an amount and a date that isn't in the future", () => {
    expect(brokenRule(() => payment(0, "2026-12-14"))).toBe("out_of_range");
    expect(brokenRule(() => payment(10, "2026-12-15"))).toBe("date_in_future");
  });
});
