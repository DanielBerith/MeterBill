import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { UsageBlock } from "../../domain/billing/tariff.js";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    openedOn: text("opened_on").notNull(),
    closedOn: text("closed_on"),
    isOverdue: integer("is_overdue", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_accounts_code").on(t.code)],
);

export const tariffs = sqliteTable(
  "tariffs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
  },
  (t) => [uniqueIndex("ux_tariffs_code").on(t.code)],
);

export const tariffPrices = sqliteTable(
  "tariff_prices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tariffId: integer("tariff_id")
      .notNull()
      .references(() => tariffs.id),
    from: text("valid_from").notNull(),
    monthlyCharge: real("monthly_charge").notNull(),
    blocks: text("blocks", { mode: "json" }).$type<UsageBlock[]>().notNull(),
  },
  (t) => [uniqueIndex("ux_tariff_prices_from").on(t.tariffId, t.from)],
);

export const meters = sqliteTable(
  "meters",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    installedOn: text("installed_on").notNull(),
    removedOn: text("removed_on"),
  },
  (t) => [uniqueIndex("ux_meters_code").on(t.code), index("ix_meters_account").on(t.accountId)],
);

export const devices = sqliteTable(
  "devices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    meterId: integer("meter_id")
      .notNull()
      .references(() => meters.id),
    serial: text("serial").notNull(),
    startValue: real("start_value").notNull(),
    installedOn: text("installed_on").notNull(),
    offset: real("offset").notNull(),
  },
  (t) => [index("ix_devices_meter").on(t.meterId)],
);

export const tariffChoices = sqliteTable(
  "tariff_choices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    meterId: integer("meter_id")
      .notNull()
      .references(() => meters.id),
    tariffId: integer("tariff_id")
      .notNull()
      .references(() => tariffs.id),
    from: text("valid_from").notNull(),
  },
  (t) => [uniqueIndex("ux_tariff_choices_from").on(t.meterId, t.from)],
);

export const readings = sqliteTable(
  "readings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    meterId: integer("meter_id")
      .notNull()
      .references(() => meters.id),
    month: text("month").notNull(),
    kind: text("kind").notNull(),
    value: real("value").notNull(),
    total: real("total").notNull(),
    usage: real("usage").notNull(),
    estimatedUsage: real("estimated_usage"),
    correctedIn: text("corrected_in"),
    isUnusual: integer("is_unusual", { mode: "boolean" }).notNull(),
    reviewNote: text("review_note"),
    recordedOn: text("recorded_on").notNull(),
    recordedBy: text("recorded_by").notNull(),
  },
  (t) => [uniqueIndex("ux_readings_month").on(t.meterId, t.month)],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    month: text("month").notNull(),
    issuedOn: text("issued_on").notNull(),
    dueOn: text("due_on").notNull(),
    total: real("total").notNull(),
    isEstimated: integer("is_estimated", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_invoices_number").on(t.number), uniqueIndex("ux_invoices_month").on(t.accountId, t.month)],
);

export const invoiceLines = sqliteTable(
  "invoice_lines",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => invoices.id),
    meterId: integer("meter_id")
      .notNull()
      .references(() => meters.id),
    kind: text("kind").notNull(),
    description: text("description").notNull(),
    quantity: real("quantity").notNull(),
    price: real("price"),
    amount: real("amount").notNull(),
  },
  (t) => [index("ix_invoice_lines_invoice").on(t.invoiceId)],
);

export const payments = sqliteTable(
  "payments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    amount: real("amount").notNull(),
    receivedOn: text("received_on").notNull(),
    reference: text("reference"),
    status: text("status").notNull(),
    recordedBy: text("recorded_by").notNull(),
    reverseReason: text("reverse_reason"),
  },
  (t) => [index("ix_payments_account").on(t.accountId)],
);

export const billingRuns = sqliteTable(
  "billing_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    month: text("month").notNull(),
    ranOn: text("ran_on").notNull(),
    ranBy: text("ran_by").notNull(),
    invoices: integer("invoices").notNull(),
    estimated: integer("estimated").notNull(),
    total: real("total").notNull(),
  },
  (t) => [uniqueIndex("ux_billing_runs_month").on(t.month)],
);
