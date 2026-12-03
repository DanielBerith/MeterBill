import type { Account, AccountStatus } from "../domain/accounts/account.js";
import type { AccountTotals } from "../domain/billing/balance.js";
import type { BillingRun } from "../domain/billing/billing-run.js";
import type { Invoice } from "../domain/billing/invoice.js";
import type { Payment, PaymentStatus } from "../domain/billing/payment.js";
import type { Tariff } from "../domain/billing/tariff.js";
import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Month } from "../domain/common/months.js";
import type { Meter } from "../domain/metering/meter.js";
import type { Reading, ReadingKind } from "../domain/metering/reading.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { Transaction, UnitOfWork } from "./common/ports.js";

export interface AccountFilter extends PageRequest {
  search?: string | undefined;
  status?: AccountStatus | undefined;
  isOverdue?: boolean | undefined;
}

export interface AccountRepository {
  get(id: number): Account | undefined;
  codeTaken(code: string): boolean;
  overdue(): Account[];
  /** What was invoiced and paid, for accounts that have any of it. */
  totals(today: DateOnly, accountId?: number): Map<number, AccountTotals>;
  list(filter: AccountFilter): Paged<Account>;
  add(account: Account): Account;
}

export interface TariffFilter extends PageRequest {
  search?: string | undefined;
}

export interface TariffRepository {
  get(id: number): Tariff | undefined;
  codeTaken(code: string): boolean;
  all(): ReadonlyMap<number, Tariff>;
  list(filter: TariffFilter): Paged<Tariff>;
  add(tariff: Tariff): Tariff;
}

export interface MeterFilter extends PageRequest {
  search?: string | undefined;
  accountId?: number | undefined;
  isActive?: boolean | undefined;
}

export interface MeterRepository {
  get(id: number): Meter | undefined;
  codeTaken(code: string): boolean;
  /** Meters that were there on at least one day of a month. */
  presentIn(month: Month, accountId?: number): Meter[];
  countActive(accountId: number): number;
  firstInstallation(): DateOnly | null;
  list(filter: MeterFilter): Paged<Meter>;
  add(meter: Meter): Meter;
}

export interface ReadingFilter extends PageRequest {
  meterId?: number | undefined;
  month?: Month | undefined;
  kind?: ReadingKind | undefined;
  /** Only unusual readings that nobody looked at. */
  needsReview?: boolean | undefined;
}

export interface ReadingRepository {
  get(id: number): Reading | undefined;
  /** The readings of a meter, the first month first. */
  ofMeter(meterId: number): Reading[];
  list(filter: ReadingFilter): Paged<Reading>;
  add(reading: Reading): Reading;
}

export interface InvoiceFilter extends PageRequest {
  search?: string | undefined;
  accountId?: number | undefined;
  month?: Month | undefined;
}

export interface InvoiceRepository {
  get(id: number): Invoice | undefined;
  count(): number;
  ofAccount(accountId: number): Invoice[];
  list(filter: InvoiceFilter): Paged<Invoice>;
  add(invoice: Invoice): Invoice;
}

export interface PaymentFilter extends PageRequest {
  accountId?: number | undefined;
  status?: PaymentStatus | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface PaymentRepository {
  get(id: number): Payment | undefined;
  ofAccount(accountId: number): Payment[];
  list(filter: PaymentFilter): Paged<Payment>;
  add(payment: Payment): Payment;
}

export interface BillingRunRepository {
  lastMonth(): Month | null;
  list(filter: PageRequest): Paged<BillingRun>;
  add(run: BillingRun): BillingRun;
}

export interface Repositories extends AuditRepositories {
  accounts: AccountRepository;
  tariffs: TariffRepository;
  meters: MeterRepository;
  readings: ReadingRepository;
  invoices: InvoiceRepository;
  payments: PaymentRepository;
  billingRuns: BillingRunRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;
export type Tx = Transaction<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
