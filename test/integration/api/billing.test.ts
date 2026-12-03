import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { Power, PowerTariff, startApp, type TestApp } from "../support/harness.js";

describe("billing", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("makes an invoice with a line per tier", async () => {
    const meter = await t.api.meter();
    t.goTo("2026-02-03");
    await t.api.read(meter.id, "2026-01", 1_350);
    expect(await t.client.getOk(`/api/accounts/${meter.accountId}/next-invoice`)).toMatchObject({ month: "2026-01", total: 136 });
    expect(await t.api.bill("2026-01")).toEqual({
      id: 1,
      month: "2026-01",
      ranOn: "2026-02-03",
      ranBy: "user1",
      invoices: 1,
      estimated: 0,
      total: 136,
    });
    const [invoice] = await t.api.invoices();
    expect(invoice).toMatchObject({
      number: "INV-000001",
      accountCode: "AC-1",
      month: "2026-01",
      dueOn: "2026-02-24",
      total: 136,
      isEstimated: false,
      lines: [
        { kind: "Fixed", quantity: 1, price: 31, amount: 31 },
        { kind: "Usage", description: "Usage 0 to 100, 2026-01", quantity: 100, price: 0.2, amount: 20 },
        { kind: "Usage", quantity: 200, price: 0.3, amount: 60 },
        { kind: "Usage", quantity: 50, price: 0.5, amount: 25 },
      ],
    });
    expect(await t.client.getOk(`/api/invoices/${invoice.id}`)).toEqual(invoice);
    expect(t.events.received("InvoiceIssued")).toMatchObject([{ invoiceNumber: "INV-000001", total: 136 }]);
  });

  it("never bills the same month twice, or one out of order", async () => {
    expect(problem(await t.api.postRun("2026-01"), 422).code).toBe("nothing_to_bill");
    await t.api.meter();
    expect(problem(await t.api.postRun("2026-01"), 422).code).toBe("month_not_over");
    t.goTo("2026-04-01");
    expect(problem(await t.api.postRun("2026-02"), 422).detail).toBe("The next month to bill is 2026-01.");
    await t.api.bill("2026-01");
    expect(problem(await t.api.postRun("2026-01"), 422).code).toBe("month_billed");
    expect(await t.api.invoices()).toHaveLength(1);
    const { id } = await t.api.account("AC-2");
    expect(problem(await t.api.postMeter(id, { code: "P-2", installedOn: "2026-01-20" }), 422).code).toBe("month_billed");
  });

  it("estimates a missing reading and corrects it later", async () => {
    const meter = await t.api.meter();
    t.goTo("2026-04-01");
    await t.api.read(meter.id, "2026-01", 1_310);
    await t.api.bill("2026-01");
    expect(await t.api.bill("2026-02")).toMatchObject({ estimated: 1, total: 105 });
    expect(t.events.received("ReadingMissing")).toMatchObject([{ meterCode: "P-1", month: "2026-02", estimatedUsage: 280 }]);
    expect(await t.api.read(meter.id, "2026-03", 1_428)).toMatchObject({ usage: 62 });
    const { items } = await t.client.getOk("/api/readings?month=2026-02");
    expect(items[0]).toMatchObject({ kind: "Corrected", usage: 56, estimatedUsage: 280, correctedIn: "2026-03" });
    await t.api.bill("2026-03");
    const [invoice] = await t.api.invoices("month=2026-03");
    expect(invoice).toMatchObject({ total: -19.4, isEstimated: false });
    expect(invoice.lines[2]).toMatchObject({ kind: "Correction", quantity: -224, price: null, amount: -62.8 });
  });

  it("prorates new prices during a month", async () => {
    const meter = await t.api.meter();
    const prices = { from: "2026-01-11", monthlyCharge: 62, blocks: [{ price: 1 }] };
    expect(ok(await t.client.post(`/api/tariffs/${Power}/prices`, prices)).prices).toHaveLength(2);
    t.goTo("2026-02-03");
    await t.api.read(meter.id, "2026-01", 1_310);
    await t.api.bill("2026-01");
    const [invoice] = await t.api.invoices();
    expect(invoice.lines.map((line: any) => line.amount)).toEqual([10, 6.45, 19.35, 1.61, 42, 210]);
    expect(problem(await t.client.post(`/api/tariffs/${Power}/prices`, { ...prices, from: "2026-01-20" }), 422).code).toBe("month_billed");
    expect(problem(await t.client.delete(`/api/tariffs/${Power}/prices/last`), 422).code).toBe("month_billed");
    ok(await t.client.post(`/api/tariffs/${Power}/prices`, { ...prices, from: "2026-03-01" }));
    expect(ok(await t.client.delete(`/api/tariffs/${Power}/prices/last`)).prices).toHaveLength(2);
  });

  it("puts all meters of an account on one invoice", async () => {
    const first = await t.api.meter();
    created(await t.api.postMeter(first.accountId, { code: "P-2" }));
    await t.api.meter({ code: "P-3" }, "AC-2");
    t.goTo("2026-02-03");
    expect(await t.api.bill("2026-01")).toMatchObject({ invoices: 2, estimated: 2, total: 93 });
    expect((await t.api.invoices("accountId=1"))[0].lines.map((line: any) => line.meterId)).toEqual([1, 2]);
    const response = await t.app.server.inject({ method: "GET", url: "/api/invoices/export?pageSize=1" });
    expect(response.body.split("\r\n")).toEqual([
      "Number,Account,Month,Issued,Due,Total",
      "INV-000002,AC-2,2026-01,2026-02-03,2026-02-24,31",
      "INV-000001,AC-1,2026-01,2026-02-03,2026-02-24,62",
      "",
    ]);
  });

  it("runs by itself on the fifth, also for months it missed", async () => {
    await t.api.meter();
    t.goTo("2026-02-04");
    expect((await t.api.dailyCheck()).billedMonths).toEqual([]);
    t.goTo("2026-04-05");
    expect((await t.api.dailyCheck()).billedMonths).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect((await t.api.dailyCheck()).billedMonths).toEqual([]);
    expect((await t.client.getOk("/api/billing-runs")).items.map((run: any) => run.month)).toEqual(["2026-03", "2026-02", "2026-01"]);
  });

  it("uses tariffs with rising blocks", async () => {
    const response = await t.client.post("/api/tariffs", { ...PowerTariff, code: "night" });
    expect(created(response)).toMatchObject({ id: 2, code: "NIGHT", unit: "kWh", prices: [{ from: "2026-01-01", monthlyCharge: 31 }] });
    expect(response.location).toBe("/api/tariffs/2");
    expect(problem(await t.client.post("/api/tariffs", PowerTariff), 409).detail).toBe("Tariff code POWER is already in use.");
    const wrong = { ...PowerTariff, code: "X", blocks: [{ upTo: 100, price: 1 }] };
    expect(problem(await t.client.post("/api/tariffs", wrong), 422).code).toBe("blocks_order");
    expect(problem(await t.client.post("/api/tariffs", { ...wrong, blocks: [] }), 400).errors).toEqual({
      blocks: ["Give at least one block."],
    });
    expect(ok(await t.client.put("/api/tariffs/2", { name: "Night power" })).name).toBe("Night power");
    expect((await t.client.getOk("/api/tariffs?search=night")).totalCount).toBe(1);
  });
});
