import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, min, or, sql, sum, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  AccountFilter,
  AccountRepository,
  MeterFilter,
  MeterRepository,
  ReadingFilter,
  ReadingRepository,
  Repositories,
} from "../../application/repositories.js";
import type { Account } from "../../domain/accounts/account.js";
import type { AccountTotals } from "../../domain/billing/balance.js";
import type { DateOnly } from "../../domain/common/dates.js";
import { firstDay, lastDay, type Month } from "../../domain/common/months.js";
import type { Meter } from "../../domain/metering/meter.js";
import type { Reading } from "../../domain/metering/reading.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import {
  SqliteBillingRunRepository,
  SqliteInvoiceRepository,
  SqlitePaymentRepository,
  SqliteTariffRepository,
} from "./billing-repositories.js";
import { accountMapping, meterMapping, readingMapping, restoreAccount, restoreMeter, restoreReading } from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { accounts, devices, invoices, meters, payments, readings, tariffChoices } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

export class SqliteAccountRepository extends Repository<Account> implements AccountRepository {
  protected readonly mapping = accountMapping;

  get(id: number): Account | undefined {
    return this.#restore(this.db.select().from(accounts).where(eq(accounts.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, accounts, eq(accounts.code, code)) > 0;
  }

  overdue(): Account[] {
    return this.#restore(this.db.select().from(accounts).where(eq(accounts.isOverdue, true)).all());
  }

  totals(today: DateOnly, accountId?: number): Map<number, AccountTotals> {
    const [i, p] = [invoices, payments];
    const invoiced = this.db
      .select({
        accountId: i.accountId,
        invoiced: sum(i.total).mapWith(Number),
        due: sql`sum(case when ${i.dueOn} < ${today} or ${i.total} < 0 then ${i.total} else 0 end)`.mapWith(Number),
      })
      .from(i)
      .where(accountId === undefined ? undefined : eq(i.accountId, accountId))
      .groupBy(i.accountId)
      .all();
    const paid = this.db
      .select({ accountId: p.accountId, paid: sum(p.amount).mapWith(Number) })
      .from(p)
      .where(and(eq(p.status, "Received"), accountId === undefined ? undefined : eq(p.accountId, accountId)))
      .groupBy(p.accountId)
      .all();
    const totals = new Map<number, AccountTotals>(paid.map((row) => [row.accountId, { invoiced: 0, due: 0, paid: row.paid }]));
    for (const { accountId: id, ...amounts } of invoiced) {
      totals.set(id, { paid: 0, ...totals.get(id), ...amounts });
    }
    return totals;
  }

  list(filter: AccountFilter): Paged<Account> {
    const a = accounts;
    const condition = allOf([
      filter.search ? or(contains(a.code, filter.search), contains(a.name, filter.search)) : undefined,
      filter.status === undefined ? undefined : eq(a.status, filter.status),
      filter.isOverdue === undefined ? undefined : eq(a.isOverdue, filter.isOverdue),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(a).where(condition).orderBy(asc(a.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, a, condition));
  }

  #restore(rows: readonly (typeof accounts.$inferSelect)[]): Account[] {
    return rows.map((row) => this.loaded(row.id, () => restoreAccount(row)));
  }
}

export class SqliteMeterRepository extends Repository<Meter> implements MeterRepository {
  protected readonly mapping = meterMapping;

  get(id: number): Meter | undefined {
    return this.#find(eq(meters.id, id))[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, meters, eq(meters.code, code)) > 0;
  }

  presentIn(month: Month, accountId?: number): Meter[] {
    return this.#find(
      allOf([
        lte(meters.installedOn, lastDay(month)),
        or(isNull(meters.removedOn), gte(meters.removedOn, firstDay(month))),
        accountId === undefined ? undefined : eq(meters.accountId, accountId),
      ]),
    );
  }

  countActive(accountId: number): number {
    return countRows(this.db, meters, and(eq(meters.accountId, accountId), isNull(meters.removedOn)));
  }

  firstInstallation(): DateOnly | null {
    return (
      this.db
        .select({ date: min(meters.installedOn) })
        .from(meters)
        .get()?.date ?? null
    );
  }

  list(filter: MeterFilter): Paged<Meter> {
    const m = meters;
    const condition = allOf([
      filter.search ? contains(m.code, filter.search) : undefined,
      filter.accountId === undefined ? undefined : eq(m.accountId, filter.accountId),
      filter.isActive === undefined ? undefined : filter.isActive ? isNull(m.removedOn) : isNotNull(m.removedOn),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(m).where(condition).orderBy(asc(m.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, m, condition));
  }

  #find(condition: SQL | undefined): Meter[] {
    return this.#restore(this.db.select().from(meters).where(condition).orderBy(asc(meters.id)).all());
  }

  #restore(rows: readonly (typeof meters.$inferSelect)[]): Meter[] {
    const [d, c] = [devices, tariffChoices];
    const ids = rows.map((row) => row.id);
    const mounted = groupBy(this.db.select().from(d).where(inArray(d.meterId, ids)).orderBy(asc(d.id)).all(), (row) => row.meterId);
    const choices = groupBy(this.db.select().from(c).where(inArray(c.meterId, ids)).orderBy(asc(c.from)).all(), (row) => row.meterId);
    return rows.map((row) => this.loaded(row.id, () => restoreMeter(row, mounted.get(row.id) ?? [], choices.get(row.id) ?? [])));
  }
}

export class SqliteReadingRepository extends Repository<Reading> implements ReadingRepository {
  protected readonly mapping = readingMapping;

  get(id: number): Reading | undefined {
    return this.#restore(this.db.select().from(readings).where(eq(readings.id, id)).all())[0];
  }

  ofMeter(meterId: number): Reading[] {
    return this.#restore(this.db.select().from(readings).where(eq(readings.meterId, meterId)).orderBy(asc(readings.month)).all());
  }

  list(filter: ReadingFilter): Paged<Reading> {
    const r = readings;
    const open = and(eq(r.isUnusual, true), isNull(r.reviewNote));
    const condition = allOf([
      filter.meterId === undefined ? undefined : eq(r.meterId, filter.meterId),
      filter.month === undefined ? undefined : eq(r.month, filter.month),
      filter.kind === undefined ? undefined : eq(r.kind, filter.kind),
      filter.needsReview === undefined ? undefined : filter.needsReview ? open : sql`not ${open}`,
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(r).where(condition).orderBy(desc(r.month), asc(r.meterId)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, r, condition));
  }

  #restore(rows: readonly (typeof readings.$inferSelect)[]): Reading[] {
    return rows.map((row) => this.loaded(row.id, () => restoreReading(row)));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    accounts: new SqliteAccountRepository(context),
    tariffs: new SqliteTariffRepository(context),
    meters: new SqliteMeterRepository(context),
    readings: new SqliteReadingRepository(context),
    invoices: new SqliteInvoiceRepository(context),
    payments: new SqlitePaymentRepository(context),
    billingRuns: new SqliteBillingRunRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
