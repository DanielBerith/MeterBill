import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records every status of an account", async () => {
    const { id } = await t.api.account();
    ok(await t.client.as("user2").post(`/api/accounts/${id}/close`));
    expect((await audit(`entityType=Account&entityId=${id}`)).map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from Active to Closed", "user2"],
      ["Account created", "user1"],
    ]);
  });

  it("records what an actual reading did to an estimate", async () => {
    const meter = await t.api.meter();
    t.goTo("2026-03-01");
    await t.api.read(meter.id, "2026-01", 1_310);
    await t.api.bill("2026-01");
    t.goTo("2026-04-01");
    await t.api.bill("2026-02");
    await t.api.as("user2").read(meter.id, "2026-03", 1_428);
    const [correction] = await audit("entityType=Reading&action=updated&actor=user2");
    expect(correction.changes).toMatchObject({ kind: { from: "Estimated", to: "Corrected" }, usage: { from: 280, to: 56 } });
  });

  it("records invoices with their lines and the run", async () => {
    await t.api.meter();
    t.goTo("2026-02-05");
    await t.api.dailyCheck();
    expect((await audit("from=2026-02-05")).map((e) => e.summary).sort()).toEqual([
      "BillingRun created",
      "Invoice created",
      "InvoiceLine created",
      "Reading created",
    ]);
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.account();
    t.goTo("2026-01-03");
    await t.api.as("user8").account("AC-2");
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-01-02")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("entityType=Account&to=2026-01-02")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("calls a request without an actor anonymous", async () => {
    const response = await t.app.server.inject({ method: "POST", url: "/api/accounts", payload: { code: "AC-9", name: "Account 009" } });
    expect(response.statusCode).toBe(201);
    expect((await audit("actor=anonymous")).map((e) => e.summary)).toEqual(["Account created"]);
  });
});
