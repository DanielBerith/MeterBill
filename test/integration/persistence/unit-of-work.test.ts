import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Account } from "../../../src/domain/accounts/account.js";
import { Invoice } from "../../../src/domain/billing/invoice.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

const account = (code: string) => Account.open(code, "Account 001", StartTime);

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("InvoiceIssued", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => void tx.accounts.add(account("AC-1")));
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);
  const invoiceFor = (owner: Account) => Invoice.issue(1, owner, "2025-12", [], false, StartTime);

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      const added = tx.accounts.add(account("AC-2"));
      tx.save();
      tx.invoices.add(invoiceFor(added));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => [tx.accounts.codeTaken("AC-2"), tx.invoices.count()])).toEqual([false, 0]);
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("publishes events once the work is saved, with the new id", async () => {
    await uow.write("user1", (tx) => {
      tx.invoices.add(invoiceFor(found(tx.accounts.get(1), "Account", 1)));
      tx.save();
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("InvoiceIssued")).toMatchObject([{ invoiceId: 1, accountCode: "AC-1" }]);
  });

  it("refuses a record that points nowhere", async () => {
    const work = uow.write("user1", (tx) => void tx.invoices.add(invoiceFor(account("AC-2"))));
    await expect(work).rejects.toThrow();
    expect(uow.read((tx) => tx.invoices.count())).toBe(0);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const loaded = found(tx.accounts.get(1), "Account", 1);
      database.db.run(sql`update accounts set version = version + 1 where id = 1`);
      loaded.rename("Account 01");
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.accounts.get(1)?.state.name)).toBe("Account 001");
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => void tx.accounts.add(account("AC-1")));
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.accounts.get(1), "Account", 1).rename("Account 001"));
    expect([audits(), uow.read((tx) => tx.accounts.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.accounts.get(1)).toBe(tx.accounts.list({}).items[0]));
  });
});
