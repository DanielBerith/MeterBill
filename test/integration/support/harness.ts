import { buildApp, type App } from "../../../src/api/app.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, type ApiResponse } from "./client.js";

export const StartTime = new Date("2026-01-01T09:00:00Z");
export const EventTypes = ["ReadingMissing", "UnusualUsage", "InvoiceIssued", "AccountOverdue"] as const;

/** The tariff of the test data. */
export const Power = 1;

export const PowerTariff = {
  code: "POWER",
  name: "Electricity",
  unit: "kWh",
  from: "2026-01-01",
  monthlyCharge: 31,
  blocks: [{ upTo: 100, price: 0.2 }, { upTo: 300, price: 0.3 }, { price: 0.5 }],
};

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: MeterApi;
  events: EventRecorder;
  goTo(date: string): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  } else {
    await app.services.tariffs.create("setup", PowerTariff);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const goTo = (date: string) => clock.set(new Date(`${date}T09:00:00Z`));
  return { app, clock, client, api: new MeterApi(client), events, goTo, close: () => app.server.close() };
}

/** Shortcuts for accounts, meters and billing over HTTP. */
export class MeterApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): MeterApi {
    return new MeterApi(this.client.as(actor));
  }

  async account(code = "AC-1"): Promise<any> {
    return created(await this.client.post("/api/accounts", { code, name: "Account 001" }));
  }

  postMeter(accountId: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    const meter = { code: "P-1", tariffId: Power, serial: "SN-1", startValue: 1_000, installedOn: "2026-01-01" };
    return this.client.post(`/api/accounts/${accountId}/meters`, { ...meter, ...overrides });
  }

  /** A new account with one meter that shows 1,000. */
  async meter(overrides: Record<string, unknown> = {}, accountCode?: string): Promise<any> {
    const { id } = await this.account(accountCode);
    return created(await this.postMeter(id, overrides));
  }

  meterStep(meterId: number, step: "replace" | "remove" | "tariff", body: Record<string, unknown>): Promise<ApiResponse> {
    return this.client.post(`/api/meters/${meterId}/${step}`, body);
  }

  postReading(meterId: number, month: string, value: number): Promise<ApiResponse> {
    return this.client.post(`/api/meters/${meterId}/readings`, { month, value });
  }

  async read(meterId: number, month: string, value: number): Promise<any> {
    return created(await this.postReading(meterId, month, value));
  }

  postRun(month: string): Promise<ApiResponse> {
    return this.client.post("/api/billing-runs", { month });
  }

  async bill(month: string): Promise<any> {
    return created(await this.postRun(month));
  }

  async pay(accountId: number, amount: number, receivedOn: string): Promise<any> {
    return created(await this.client.post(`/api/accounts/${accountId}/payments`, { amount, receivedOn }));
  }

  async dailyCheck(): Promise<any> {
    return ok(await this.client.post("/api/daily-checks"));
  }

  async invoices(query = ""): Promise<any[]> {
    return (await this.client.getOk(`/api/invoices?${query}`)).items;
  }
}
