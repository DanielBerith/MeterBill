import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccountStatuses } from "../../../src/domain/accounts/account.js";
import { ChargeKinds } from "../../../src/domain/billing/rating.js";
import { PaymentStatuses } from "../../../src/domain/billing/payment.js";
import { ReadingKinds } from "../../../src/domain/metering/reading.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ seed: true, now: "2026-12-03T09:00:00Z" });
  });

  afterAll(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(`${url}pageSize=100`)).items;
  const distinct = (values: string[]) => [...new Set(values)].sort();

  it("has readings, invoice lines, accounts and payments of every kind", async () => {
    expect(distinct((await items("/api/readings?")).map((reading) => reading.kind))).toEqual([...ReadingKinds].sort());
    const lines = (await items("/api/invoices?")).flatMap((invoice) => invoice.lines);
    expect(distinct(lines.map((line) => line.kind))).toEqual([...ChargeKinds].sort());
    expect(distinct((await items("/api/accounts?")).map((account) => account.status))).toEqual([...AccountStatuses].sort());
    expect(distinct((await items("/api/payments?")).map((payment) => payment.status))).toEqual([...PaymentStatuses].sort());
  });

  it("has a replaced device, unusual usage and overdue accounts", async () => {
    expect((await items("/api/meters?")).filter((meter) => meter.devices.length === 2)).toHaveLength(1);
    expect(await items("/api/readings?needsReview=true&")).toHaveLength(1);
    expect(await items("/api/accounts?isOverdue=true&")).toHaveLength(2);
  });

  it("has one meter that still has to be read", async () => {
    expect((await items("/api/missing-readings?")).map((line) => line.meterCode)).toEqual(["P-103"]);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    expect((await other.client.getOk("/api/meters")).totalCount).toBe(5);
    expect((await other.client.getOk("/api/billing-runs")).totalCount).toBeGreaterThanOrEqual(7);
    await other.close();
  });
});
