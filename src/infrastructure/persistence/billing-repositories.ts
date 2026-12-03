import { asc, desc, eq, gte, inArray, lte, max, or, type SQL } from "drizzle-orm";
import { paged, pageWindow, type PageRequest, type Paged } from "../../application/common/paging.js";
import type {
  BillingRunRepository,
  InvoiceFilter,
  InvoiceRepository,
  PaymentFilter,
  PaymentRepository,
  TariffFilter,
  TariffRepository,
} from "../../application/repositories.js";
import { BillingRun } from "../../domain/billing/billing-run.js";
import type { Invoice } from "../../domain/billing/invoice.js";
import type { Payment } from "../../domain/billing/payment.js";
import type { Tariff } from "../../domain/billing/tariff.js";
import type { Month } from "../../domain/common/months.js";
import {
  billingRunMapping,
  invoiceMapping,
  paymentMapping,
  restoreInvoice,
  restorePayment,
  restoreTariff,
  tariffMapping,
} from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { billingRuns, invoiceLines, invoices, payments, tariffPrices, tariffs } from "./schema.js";

export class SqliteTariffRepository extends Repository<Tariff> implements TariffRepository {
  protected readonly mapping = tariffMapping;

  get(id: number): Tariff | undefined {
    return this.#restore(this.db.select().from(tariffs).where(eq(tariffs.id, id)).all())[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, tariffs, eq(tariffs.code, code)) > 0;
  }

  all(): ReadonlyMap<number, Tariff> {
    return new Map(this.#restore(this.db.select().from(tariffs).all()).map((tariff) => [tariff.id, tariff]));
  }

  list(filter: TariffFilter): Paged<Tariff> {
    const t = tariffs;
    const condition = filter.search ? or(contains(t.code, filter.search), contains(t.name, filter.search)) : undefined;
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(t).where(condition).orderBy(asc(t.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, t, condition));
  }

  #restore(rows: readonly (typeof tariffs.$inferSelect)[]): Tariff[] {
    const p = tariffPrices;
    const ids = rows.map((row) => row.id);
    const prices = groupBy(this.db.select().from(p).where(inArray(p.tariffId, ids)).orderBy(asc(p.from)).all(), (row) => row.tariffId);
    return rows.map((row) => this.loaded(row.id, () => restoreTariff(row, prices.get(row.id) ?? [])));
  }
}

export class SqliteInvoiceRepository extends Repository<Invoice> implements InvoiceRepository {
  protected readonly mapping = invoiceMapping;

  get(id: number): Invoice | undefined {
    return this.#restore(this.db.select().from(invoices).where(eq(invoices.id, id)).all())[0];
  }

  count(): number {
    return countRows(this.db, invoices, undefined);
  }

  ofAccount(accountId: number): Invoice[] {
    return this.#restore(this.db.select().from(invoices).where(eq(invoices.accountId, accountId)).orderBy(asc(invoices.month)).all());
  }

  list(filter: InvoiceFilter): Paged<Invoice> {
    const i = invoices;
    const condition = allOf([
      filter.search ? contains(i.number, filter.search) : undefined,
      filter.accountId === undefined ? undefined : eq(i.accountId, filter.accountId),
      filter.month === undefined ? undefined : eq(i.month, filter.month),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(i).where(condition).orderBy(desc(i.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, i, condition));
  }

  #restore(rows: readonly (typeof invoices.$inferSelect)[]): Invoice[] {
    const l = invoiceLines;
    const ids = rows.map((row) => row.id);
    const lines = groupBy(this.db.select().from(l).where(inArray(l.invoiceId, ids)).orderBy(asc(l.id)).all(), (row) => row.invoiceId);
    return rows.map((row) => this.loaded(row.id, () => restoreInvoice(row, lines.get(row.id) ?? [])));
  }
}

export class SqlitePaymentRepository extends Repository<Payment> implements PaymentRepository {
  protected readonly mapping = paymentMapping;

  get(id: number): Payment | undefined {
    return this.#find(eq(payments.id, id))[0];
  }

  ofAccount(accountId: number): Payment[] {
    return this.#find(eq(payments.accountId, accountId));
  }

  list(filter: PaymentFilter): Paged<Payment> {
    const p = payments;
    const condition = allOf([
      filter.accountId === undefined ? undefined : eq(p.accountId, filter.accountId),
      filter.status === undefined ? undefined : eq(p.status, filter.status),
      filter.from === undefined ? undefined : gte(p.receivedOn, filter.from),
      filter.to === undefined ? undefined : lte(p.receivedOn, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(p).where(condition).orderBy(desc(p.receivedOn), desc(p.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, p, condition));
  }

  #find(condition: SQL): Payment[] {
    return this.#restore(this.db.select().from(payments).where(condition).orderBy(asc(payments.receivedOn), asc(payments.id)).all());
  }

  #restore(rows: readonly (typeof payments.$inferSelect)[]): Payment[] {
    return rows.map((row) => this.loaded(row.id, () => restorePayment(row)));
  }
}

export class SqliteBillingRunRepository extends Repository<BillingRun> implements BillingRunRepository {
  protected readonly mapping = billingRunMapping;

  lastMonth(): Month | null {
    return (
      this.db
        .select({ month: max(billingRuns.month) })
        .from(billingRuns)
        .get()?.month ?? null
    );
  }

  list(filter: PageRequest): Paged<BillingRun> {
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(billingRuns).orderBy(desc(billingRuns.month)).limit(size).offset(offset).all();
    const runs = rows.map((row) => this.loaded(row.id, () => BillingRun.restore(row)));
    return paged(runs, page, size, countRows(this.db, billingRuns, undefined));
  }
}
