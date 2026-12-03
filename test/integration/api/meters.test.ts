import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { Power, PowerTariff, startApp, type TestApp } from "../support/harness.js";

describe("meters", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are installed for an account", async () => {
    const { id } = await t.api.account();
    const response = await t.api.postMeter(id, { code: "p-1" });
    const meter = created(response);
    expect(response.location).toBe(`/api/meters/${meter.id}`);
    expect(meter).toEqual({
      id: 1,
      code: "P-1",
      accountId: id,
      accountCode: "AC-1",
      installedOn: "2026-01-01",
      removedOn: null,
      devices: [{ serial: "SN-1", startValue: 1_000, installedOn: "2026-01-01" }],
      tariffs: [{ tariffId: Power, tariffCode: "POWER", from: "2026-01-01" }],
    });
    expect(await t.client.getOk(`/api/meters/${meter.id}`)).toEqual(meter);
    expect(problem(await t.api.postMeter(id), 409).detail).toBe("Meter code P-1 is already in use.");
    expect(problem(await t.api.postMeter(id, { installedOn: "2026-01-02" }), 422).code).toBe("date_in_future");
    expect(problem(await t.api.postMeter(id, { installedOn: "2025-12-31" }), 422).code).toBe("no_prices");
    problem(await t.api.postMeter(id, { tariffId: 99 }), 404);
    expect(Object.keys(problem(await t.api.postMeter(id, { startValue: -1, serial: "" }), 400).errors)).toEqual(["serial", "startValue"]);
  });

  it("are replaced without losing usage", async () => {
    const { id } = await t.api.meter();
    t.goTo("2026-02-20");
    await t.api.read(id, "2026-01", 1_310);
    const next = { serial: "SN-2", startValue: 0, installedOn: "2026-02-10" };
    expect(problem(await t.api.meterStep(id, "replace", { ...next, finalValue: 1_300 }), 422).code).toBe("reading_went_back");
    expect(ok(await t.api.meterStep(id, "replace", { ...next, finalValue: 1_400 })).devices).toHaveLength(2);
    expect(await t.api.read(id, "2026-02", 190)).toMatchObject({ value: 190, usage: 280 });
    await t.api.bill("2026-01");
    expect(problem(await t.api.meterStep(id, "replace", { ...next, finalValue: 200, installedOn: "2026-01-31" }), 422).code).toBe(
      "month_billed",
    );
    expect(await t.client.getOk(`/api/meters/${id}/usage`)).toEqual({
      meterId: id,
      averagePerDay: 10,
      nextReading: "2026-03",
      months: [
        { month: "2026-01", kind: "Actual", usage: 310, perDay: 10 },
        { month: "2026-02", kind: "Actual", usage: 280, perDay: 10 },
      ],
    });
  });

  it("end with a final reading", async () => {
    const { id, accountId } = await t.api.meter();
    expect(problem(await t.client.post(`/api/accounts/${accountId}/close`), 422).code).toBe("meters_active");
    t.goTo("2026-02-20");
    expect(problem(await t.api.meterStep(id, "remove", { finalValue: 1_400, removedOn: "2026-02-14" }), 422).code).toBe(
      "month_out_of_order",
    );
    await t.api.read(id, "2026-01", 1_310);
    expect(ok(await t.api.meterStep(id, "remove", { finalValue: 1_450, removedOn: "2026-02-14" })).removedOn).toBe("2026-02-14");
    expect(await t.client.getOk(`/api/meters/${id}/usage`)).toMatchObject({ nextReading: null, months: [{}, { usage: 140, perDay: 10 }] });
    expect(ok(await t.client.post(`/api/accounts/${accountId}/close`)).status).toBe("Closed");
    t.goTo("2026-04-10");
    expect(problem(await t.api.postReading(id, "2026-03", 1_500), 422).code).toBe("meter_not_present");
    expect((await t.api.dailyCheck()).billedMonths).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect((await t.api.invoices()).map((invoice) => [invoice.month, invoice.total])).toEqual([
      ["2026-02", 52.5],
      ["2026-01", 116],
    ]);
  });

  it("change tariff in a month that wasn't billed", async () => {
    const night = created(await t.client.post("/api/tariffs", { ...PowerTariff, code: "NIGHT", monthlyCharge: 62 }));
    const { id } = await t.api.meter();
    t.goTo("2026-02-20");
    await t.api.bill("2026-01");
    const change = (from: string) => t.api.meterStep(id, "tariff", { tariffId: night.id, from });
    expect(problem(await change("2026-01-20"), 422).code).toBe("month_billed");
    expect(ok(await change("2026-02-15")).tariffs[1]).toEqual({ tariffId: night.id, tariffCode: "NIGHT", from: "2026-02-15" });
    const { lines } = await t.client.getOk("/api/accounts/1/next-invoice");
    expect(lines.map((line: any) => line.amount)).toEqual([15.5, 31]);
  });

  it("are filtered", async () => {
    await t.api.meter();
    const { id } = await t.api.meter({ code: "W-1" }, "AC-2");
    t.goTo("2026-01-20");
    ok(await t.api.meterStep(id, "remove", { finalValue: 1_000, removedOn: "2026-01-20" }));
    const codes = async (query: string) => (await t.client.getOk(`/api/meters?${query}`)).items.map((meter: any) => meter.code);
    expect(await codes("")).toEqual(["P-1", "W-1"]);
    expect(await codes("isActive=true")).toEqual(["P-1"]);
    expect(await codes("isActive=false")).toEqual(["W-1"]);
    expect(await codes("accountId=2")).toEqual(["W-1"]);
    expect(await codes("search=p-")).toEqual(["P-1"]);
  });
});

describe("readings", () => {
  let t: TestApp;
  let meterId: number;

  beforeEach(async () => {
    t = await startApp();
    meterId = (await t.api.meter()).id;
  });

  afterEach(async () => {
    await t.close();
  });

  it("are recorded per month and can be replaced until it is billed", async () => {
    t.goTo("2026-02-01");
    expect(await t.api.read(meterId, "2026-01", 1_500)).toEqual({
      id: 1,
      meterId,
      meterCode: "P-1",
      month: "2026-01",
      kind: "Actual",
      value: 1_500,
      usage: 500,
      estimatedUsage: null,
      correctedIn: null,
      isUnusual: false,
      reviewNote: null,
      recordedOn: "2026-02-01",
      recordedBy: "user1",
    });
    expect(await t.api.read(meterId, "2026-01", 1_310)).toMatchObject({ id: 1, usage: 310 });
    await t.api.bill("2026-01");
    expect(problem(await t.api.postReading(meterId, "2026-01", 1_320), 422).code).toBe("month_billed");
    expect(problem(await t.api.postReading(meterId, "2026-02", 1_300), 422).code).toBe("reading_went_back");
    expect(Object.keys(problem(await t.api.postReading(meterId, "February", -1), 400).errors)).toEqual(["month", "value"]);
  });

  it("flag unusual usage until somebody looked at it", async () => {
    t.goTo("2026-05-01");
    for (const [i, value] of [1_310, 1_590, 1_900].entries()) {
      await t.api.read(meterId, `2026-0${i + 1}`, value);
    }
    const high = await t.api.read(meterId, "2026-04", 3_000);
    expect(high.isUnusual).toBe(true);
    expect(t.events.received("UnusualUsage")).toMatchObject([{ meterCode: "P-1", month: "2026-04", usage: 1_100 }]);
    const open = async (needs: boolean) => (await t.client.getOk(`/api/readings?needsReview=${needs}`)).totalCount;
    expect([await open(true), await open(false)]).toEqual([1, 3]);
    expect(ok(await t.client.post(`/api/readings/${high.id}/review`, { note: "Building work" })).reviewNote).toBe("Building work");
    expect([await open(true), await open(false)]).toEqual([0, 4]);
  });

  it("show which meters still have to be read", async () => {
    await t.api.meter({ code: "P-2" }, "AC-2");
    t.goTo("2026-02-01");
    await t.api.read(meterId, "2026-01", 1_310);
    const missing = async (query = "") => (await t.client.getOk(`/api/missing-readings${query}`)).items;
    expect(await missing()).toEqual([{ meterId: 2, meterCode: "P-2", accountCode: "AC-2", month: "2026-01" }]);
    expect(await missing("?month=2026-02")).toHaveLength(2);
    expect(await missing("?month=2025-12")).toEqual([]);
  });

  it("are filtered", async () => {
    t.goTo("2026-03-01");
    await t.api.read(meterId, "2026-01", 1_310);
    await t.api.bill("2026-01");
    await t.api.bill("2026-02");
    const months = async (query: string) => (await t.client.getOk(`/api/readings?${query}`)).items.map((reading: any) => reading.month);
    expect(await months("")).toEqual(["2026-02", "2026-01"]);
    expect(await months("kind=estimated")).toEqual(["2026-02"]);
    expect(await months("month=2026-01")).toEqual(["2026-01"]);
    expect(await months("meterId=99")).toEqual([]);
  });
});
