import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("accounts", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are opened and renamed", async () => {
    const response = await t.client.post("/api/accounts", { code: "ac-1", name: "Account 001" });
    expect(created(response)).toEqual({
      id: 1,
      code: "AC-1",
      name: "Account 001",
      status: "Active",
      openedOn: "2026-01-01",
      closedOn: null,
      isOverdue: false,
      balance: 0,
      overdue: 0,
    });
    expect(response.location).toBe("/api/accounts/1");
    problem(await t.client.post("/api/accounts", { code: "AC-1", name: "Again" }), 409);
    expect(ok(await t.client.put("/api/accounts/1", { name: "Account 01" })).name).toBe("Account 01");
    expect(Object.keys(problem(await t.client.post("/api/accounts", { code: "A B" }), 400).errors)).toEqual(["code", "name"]);
  });

  it("owe what is invoiced and not paid", async () => {
    const { accountId } = await t.api.meter();
    t.goTo("2026-02-05");
    await t.api.dailyCheck();
    const account = () => t.client.getOk(`/api/accounts/${accountId}`);
    expect(await account()).toMatchObject({ balance: 31, overdue: 0 });
    const payment = await t.api.pay(accountId, 20, "2026-02-05");
    expect(payment).toMatchObject({ accountId, amount: 20, reference: null, status: "Received", recordedBy: "user1" });
    expect(await account()).toMatchObject({ balance: 11, overdue: 0 });
    t.goTo("2026-02-26");
    expect((await t.api.dailyCheck()).overdueAccounts).toEqual([]);
    t.goTo("2026-02-27");
    expect((await t.api.dailyCheck()).overdueAccounts).toEqual([{ id: accountId, code: "AC-1", amount: 11 }]);
    expect((await t.api.dailyCheck()).overdueAccounts).toEqual([]);
    expect(t.events.received("AccountOverdue")).toMatchObject([{ accountCode: "AC-1", amount: 11 }]);
    expect((await t.client.getOk("/api/accounts?isOverdue=true")).totalCount).toBe(1);
    await t.api.pay(accountId, 30, "2026-02-27");
    expect(await account()).toMatchObject({ balance: -19, overdue: 0, isOverdue: false });
  });

  it("owe a payment again when it is reversed", async () => {
    const { accountId } = await t.api.meter();
    t.goTo("2026-02-05");
    await t.api.dailyCheck();
    const { id } = await t.api.pay(accountId, 31, "2026-02-05");
    t.goTo("2026-03-01");
    const reversed = ok(await t.client.post(`/api/payments/${id}/reverse`, { reason: "Returned by the bank" }));
    expect(reversed).toMatchObject({ status: "Reversed", reverseReason: "Returned by the bank" });
    expect(await t.client.getOk(`/api/accounts/${accountId}`)).toMatchObject({ balance: 31, overdue: 31, isOverdue: true });
    expect(t.events.received("AccountOverdue")).toHaveLength(1);
    problem(await t.client.post(`/api/payments/${id}/reverse`, { reason: "Again" }), 409);
    expect((await t.client.getOk("/api/payments?status=received")).totalCount).toBe(0);
    expect((await t.client.getOk(`/api/payments?accountId=${accountId}&from=2026-02-05&to=2026-02-05`)).totalCount).toBe(1);
    expect((await t.client.getOk(`/api/payments/${id}`)).status).toBe("Reversed");
  });

  it("have a statement", async () => {
    const { accountId } = await t.api.meter();
    t.goTo("2026-03-05");
    await t.api.dailyCheck();
    await t.api.pay(accountId, 50, "2026-03-04");
    const statement = (query: string) => t.client.getOk(`/api/accounts/${accountId}/statement?${query}`);
    expect(await statement("")).toEqual({
      from: "2025-03-06",
      to: "2026-03-05",
      opening: 0,
      lines: [
        { date: "2026-03-04", description: "Payment", amount: -50, balance: -50 },
        { date: "2026-03-05", description: "INV-000001 for 2026-01", amount: 31, balance: -19 },
        { date: "2026-03-05", description: "INV-000002 for 2026-02", amount: 31, balance: 12 },
      ],
      closing: 12,
    });
    expect(await statement("from=2026-03-05&to=2026-03-05")).toMatchObject({ opening: -50, closing: 12 });
  });

  it("check their payments", async () => {
    const { id } = await t.api.account();
    const pay = (body: object) => t.client.post(`/api/accounts/${id}/payments`, { amount: 10, receivedOn: "2026-01-01", ...body });
    expect(problem(await pay({ receivedOn: "2026-01-02" }), 422).code).toBe("date_in_future");
    expect(Object.keys(problem(await pay({ amount: 1.234, receivedOn: "today" }), 400).errors)).toEqual(["amount", "receivedOn"]);
    problem(await t.client.post("/api/accounts/99/payments", { amount: 10, receivedOn: "2026-01-01" }), 404);
  });

  it("are filtered", async () => {
    await t.api.account();
    const { id } = await t.api.account("AC-2");
    ok(await t.client.post(`/api/accounts/${id}/close`));
    const codes = async (query: string) => (await t.client.getOk(`/api/accounts?${query}`)).items.map((account: any) => account.code);
    expect(await codes("")).toEqual(["AC-1", "AC-2"]);
    expect(await codes("status=closed")).toEqual(["AC-2"]);
    expect(await codes("search=ac-1")).toEqual(["AC-1"]);
    expect(await codes("isOverdue=true")).toEqual([]);
  });
});
