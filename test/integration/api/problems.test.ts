import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { PowerTariff, startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/accounts/99999",
    "/api/accounts/99999/statement",
    "/api/accounts/99999/next-invoice",
    "/api/accounts/abc",
    "/api/tariffs/99999",
    "/api/meters/99999",
    "/api/meters/99999/usage",
    "/api/invoices/99999",
    "/api/payments/99999",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/accounts", '{"code":'],
    ["/api/tariffs", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/accounts", "code=AC-1", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/accounts?status=Lost", "status"],
    ["/api/accounts/1/statement?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/meters?isActive=maybe", "isActive"],
    ["/api/readings?kind=Guessed", "kind"],
    ["/api/missing-readings?month=2026-13", "month"],
    ["/api/invoices?month=March", "month"],
    ["/api/invoices/export?accountId=0", "accountId"],
    ["/api/payments?from=2026-02-30", "from"],
    ["/api/billing-runs?pageSize=101", "pageSize"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const blocks = [{ upTo: 200, price: 1 }, { upTo: 100, price: 2 }, { price: 3 }];
    expect(problem(await t.client.post("/api/tariffs", { ...PowerTariff, code: "X", blocks }), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "blocks_order",
      detail: "Every block needs a higher limit than the one before it, and the last block none.",
    });
  });
});
