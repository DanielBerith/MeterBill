import { SystemActor } from "../application/common/ports.js";
import type { AccountOverdue } from "../domain/accounts/account.js";
import type { InvoiceIssued } from "../domain/billing/invoice.js";
import type { ReadingMissing, UnusualUsage } from "../domain/metering/reading.js";
import { DailyJob } from "../infrastructure/jobs/daily-job.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText, readTimeOfDay } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5101, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "meterbill.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const jobEnabled = readBoolean(env, "DAILY_JOB_ENABLED", true);
const minuteOfDay = readTimeOfDay(env, "DAILY_JOB_TIME", "04:00");
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, services, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<ReadingMissing>("ReadingMissing", (e) =>
  server.log.info(`Meter ${e.meterCode} has no reading for ${e.month}; ${e.estimatedUsage} is billed for now.`),
);
events.register<UnusualUsage>("UnusualUsage", (e) => server.log.info(`Meter ${e.meterCode} used ${e.usage} in ${e.month}.`));
events.register<InvoiceIssued>("InvoiceIssued", (e) => server.log.info(`Account ${e.accountCode} owes ${e.total} for ${e.month}.`));
events.register<AccountOverdue>("AccountOverdue", (e) => server.log.info(`Account ${e.accountCode} is ${e.amount} overdue.`));

if (jobEnabled) {
  const job = new DailyJob({
    name: "Billing check",
    clock,
    minuteOfDay,
    work: async () => {
      const { billedMonths, overdueAccounts } = await services.billing.dailyCheck(SystemActor);
      return `billed months: ${billedMonths.length}, accounts that became overdue: ${overdueAccounts.length}`;
    },
    logger: { info: (message) => server.log.info(message), error: (message, error) => server.log.error({ err: error }, message) },
  });
  job.start();
  server.addHook("onClose", async () => job.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
