import { describe, expect, it } from "vitest";
import { ensureCanBill, isDue } from "../../../src/domain/billing/billing-run.js";
import { Invoice, invoiceLines } from "../../../src/domain/billing/invoice.js";
import { chargesFor, ratePeriods, totalOf } from "../../../src/domain/billing/rating.js";
import { Tariff } from "../../../src/domain/billing/tariff.js";
import { account, brokenRule, history, meter, NightPower, on, tariff, tariffs } from "../support/test-data.js";

describe("a tariff", () => {
  const prices = (from: string, ...limits: (number | null)[]) => ({
    from,
    monthlyCharge: 10,
    blocks: limits.map((upTo) => ({ upTo, price: 1 })),
  });

  it("has blocks with rising limits, of which the last is open", () => {
    const create = (...limits: (number | null)[]) => Tariff.create("WATER", "Water", "m3", prices("2026-01-01", ...limits));
    expect(create(null).prices).toHaveLength(1);
    expect(brokenRule(() => create())).toBe("no_blocks");
    for (const limits of [[100], [100, 100, null], [null, null], [200, 100, null]]) {
      expect(brokenRule(() => create(...limits))).toBe("blocks_order");
    }
  });

  it("gets new prices from a later date", () => {
    const power = tariff();
    power.addPrices(prices("2026-03-16", null));
    expect(power.pricesOn("2026-03-15").state.monthlyCharge).toBe(31);
    expect(power.pricesOn("2026-03-16").state.monthlyCharge).toBe(10);
    expect(brokenRule(() => power.pricesOn("2024-12-31"))).toBe("no_prices");
    expect(brokenRule(() => power.addPrices(prices("2026-03-16", null)))).toBe("prices_order");
    expect(power.removeLastPrices().from).toBe("2026-03-16");
    expect(brokenRule(() => power.removeLastPrices())).toBe("only_prices");
  });
});

describe("the charges of a month", () => {
  const of = (usage: number, month = "2026-03", of = meter(), known = tariffs(tariff())) =>
    chargesFor(usage, month, ratePeriods(of, month, known)).map(({ description, quantity, amount }) => [description, quantity, amount]);

  it("have a line for every block that is used", () => {
    expect(of(350)).toEqual([
      ["Fixed charge, 2026-03", 1, 31],
      ["Usage 0 to 100, 2026-03", 100, 20],
      ["Usage 100 to 300, 2026-03", 200, 60],
      ["Usage above 300, 2026-03", 50, 25],
    ]);
    expect(of(100)).toHaveLength(2);
    expect(of(0)).toEqual([["Fixed charge, 2026-03", 1, 31]]);
  });

  it("are prorated when the prices change during it", () => {
    const power = tariff();
    power.addPrices({ from: "2026-03-11", monthlyCharge: 62, blocks: [{ upTo: null, price: 1 }] });
    expect(of(310, "2026-03", meter(), tariffs(power))).toEqual([
      ["Fixed charge, 2026-03-01 to 2026-03-10", 0.3226, 10],
      ["Usage 0 to 32.258, 2026-03-01 to 2026-03-10", 32.258, 6.45],
      ["Usage 32.258 to 96.774, 2026-03-01 to 2026-03-10", 64.516, 19.35],
      ["Usage above 96.774, 2026-03-01 to 2026-03-10", 3.226, 1.61],
      ["Fixed charge, 2026-03-11 to 2026-03-31", 0.6774, 42],
      ["Usage, 2026-03-11 to 2026-03-31", 210, 210],
    ]);
  });

  it("are prorated when the meter gets another tariff", () => {
    const m = meter();
    m.changeTariff(NightPower, "2026-03-11");
    const periods = ratePeriods(m, "2026-03", tariffs(tariff(), tariff(NightPower, 62)));
    expect(periods.map(({ from, to, days, prices }) => [from, to, days, prices.monthlyCharge])).toEqual([
      ["2026-03-01", "2026-03-10", 10, 31],
      ["2026-03-11", "2026-03-31", 21, 62],
    ]);
  });

  it("only count the days that the meter was there", () => {
    const m = meter("2026-03-22");
    expect(of(100, "2026-03", m)).toEqual([
      ["Fixed charge, 2026-03-22 to 2026-03-31", 0.3226, 10],
      ["Usage 0 to 32.258, 2026-03-22 to 2026-03-31", 32.258, 6.45],
      ["Usage 32.258 to 96.774, 2026-03-22 to 2026-03-31", 64.516, 19.35],
      ["Usage above 96.774, 2026-03-22 to 2026-03-31", 3.226, 1.61],
    ]);
    expect(of(100, "2026-02", m)).toEqual([]);
  });
});

describe("an invoice", () => {
  it("corrects the months that were estimated", () => {
    const m = meter();
    const known = tariffs(tariff());
    const [, estimated] = history(m, 1_310, null);
    expect(totalOf(invoiceLines({ meter: m, reading: estimated!, corrected: [] }, "2026-02", known))).toBe(105);
    const readings = history(m, 1_310, null, 1_428);
    const lines = invoiceLines({ meter: m, reading: readings[2]!, corrected: [readings[1]!] }, "2026-03", known);
    expect(lines.map(({ kind, description, quantity, amount }) => [kind, description, quantity, amount])).toEqual([
      ["Fixed", "Fixed charge, 2026-03", 1, 31],
      ["Usage", "Usage 0 to 100, 2026-03", 62, 12.4],
      ["Correction", "Correction for 2026-02: 56 instead of 280", -224, -62.8],
    ]);
  });

  it("adds up its lines and is due in three weeks", () => {
    const line = { meterId: 7, kind: "Fixed" as const, description: "Fixed charge", quantity: 1, price: 31, amount: 31 };
    const issued = Invoice.issue(12, account(), "2026-03", [line, { ...line, amount: 0.1 }], false, on("2026-04-05"));
    issued.assignId(9);
    expect(issued.state).toMatchObject({ number: "INV-000012", total: 31.1, issuedOn: "2026-04-05", dueOn: "2026-04-26" });
    expect(issued.dequeueEvents()).toMatchObject([
      { type: "InvoiceIssued", invoiceId: 9, accountCode: "AC-1", month: "2026-03", total: 31.1 },
    ]);
  });
});

describe("a billing run", () => {
  it.each([
    ["2026-02", "2026-02", "month_billed"],
    ["2026-01", "2026-02", "month_billed"],
    ["2026-04", "2026-02", "month_out_of_order"],
    ["2026-02", null, "month_out_of_order"],
  ])("for %s after %s breaks %s", (month, last, code) => {
    expect(brokenRule(() => ensureCanBill(month, last, "2026-01", on("2026-12-01")))).toBe(code);
  });

  it("takes the next month that is over", () => {
    ensureCanBill("2026-01", null, "2026-01", on("2026-02-01"));
    ensureCanBill("2026-02", "2026-01", "2026-01", on("2026-03-01"));
    expect(brokenRule(() => ensureCanBill("2026-02", "2026-01", "2026-01", on("2026-02-28")))).toBe("month_not_over");
    expect(brokenRule(() => ensureCanBill("2026-02", null, null, on("2026-03-01")))).toBe("nothing_to_bill");
  });

  it("is due on the fifth", () => {
    expect([isDue("2026-02", on("2026-03-04")), isDue("2026-02", on("2026-03-05"))]).toEqual([false, true]);
  });
});
