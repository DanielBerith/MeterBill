import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const statuses = (responses: { status: number }[]) => responses.map((response) => response.status).sort();

  it("bill a month once", async () => {
    await t.api.meter();
    t.goTo("2026-02-05");
    expect(statuses(await Promise.all([t.api.postRun("2026-01"), t.api.postRun("2026-01")]))).toEqual([201, 422]);
    expect(await t.api.invoices()).toHaveLength(1);
  });

  it("leave one reading per month", async () => {
    const { id } = await t.api.meter();
    expect(statuses(await Promise.all([t.api.postReading(id, "2026-01", 1_010), t.api.postReading(id, "2026-01", 1_020)]))).toEqual([
      201, 201,
    ]);
    expect((await t.client.getOk("/api/readings")).items).toMatchObject([{ value: 1_020, usage: 20 }]);
  });
});
