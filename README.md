# MeterBill

Utility metering and billing, for electricity, water or anything else that is measured. Meters are read once a month, and every month
is billed once.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How a month is billed

| Step | Rule |
| --- | --- |
| Reading | What a meter showed at the end of a month. It can't be lower than the reading before it, and can be replaced until the month is billed |
| Missing reading | Estimated from the average usage per day of up to 12 months |
| Correction | The next actual reading shows what was really used. That is divided over the estimated months, and the difference is on the next invoice |
| Fixed charge | Per month, for the days that the meter was there |
| Usage | One line for each block of the tariff that was used |
| Price change during a month | Usage, fixed charge and block limits are divided over the days before and after it |
| Unusual usage | More than twice the average per day, or less than a quarter of it, once three months are known |

Months are billed in order. A billed month is closed: no reading, replacement, tariff change or new price can be dated in it. An
invoice is due after 21 days. When a correction is larger than the rest of the invoice, its total is negative and the account keeps the
difference.

## What is built

- **Accounts** with the statuses `Active` and `Closed`, a balance, the part of it that is overdue, and a statement. Any other change of
  status is rejected with `409 Conflict`. An account can be closed once its meters are removed.
- **Meters** that keep counting when their device is replaced, and end with a final reading.
- **Tariffs** with usage blocks, a fixed monthly charge and prices that start on a date. A meter can change to another tariff on any day.
- **Readings**, a list of the meters that still have to be read, and a list of unusual usage that nobody looked at.
- **Billing runs** by hand or by the daily job, which bills a month on the fifth day after it and also finds months it missed.
- **Invoices** per account with the lines of all its meters, a preview of the next one, and a CSV export.
- **Payments**, which can be reversed.
- **One writer at a time**: every write runs in one SQLite transaction that takes the write lock before it reads, so two billing runs
  can't bill the same month. Saving a stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Account`, `Meter`, `Device`, `TariffChoice`, `Tariff`, `Prices`, `Reading`, `Invoice`, `InvoiceLine`, `BillingRun` and `Payment`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `ReadingMissing`, with the usage that is billed for now;
  - `UnusualUsage`, when a reading is recorded;
  - `InvoiceIssued`, with its total;
  - `AccountOverdue`, when an account becomes overdue.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: eight months of readings and seven or eight billing runs, with a price change during a month, a replaced device, estimates that were
corrected, unusual usage, a returned payment, overdue accounts and a closed account.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Prepaid tokens
- Time-of-use tariffs
- Disconnection workflow
- Late fees
- Bulk reading import

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and records.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5101`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `meterbill.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5101` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `meterbill.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `DAILY_JOB_ENABLED` | `true` | Bill months and check accounts every day |
| `DAILY_JOB_TIME` | `04:00` | When to do that, in UTC |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database. Dates are today's, because billed months are closed.

```bash
TODAY=$(date -u +%F)
MONTH=$(date -u +%Y-%m)

# What an account owes, its statement and its next invoice so far
curl http://localhost:5101/api/accounts/2
curl http://localhost:5101/api/accounts/2/statement
curl http://localhost:5101/api/accounts/2/next-invoice

# Pay part of it
curl -X POST http://localhost:5101/api/accounts/2/payments -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"amount":100,"receivedOn":"'$TODAY'","reference":"Transfer 1"}'

# Read a meter, then try a lower reading
curl -X POST http://localhost:5101/api/meters/1/readings -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"month":"'$MONTH'","value":990}'
curl -X POST http://localhost:5101/api/meters/1/readings -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"month":"'$MONTH'","value":12}'
curl http://localhost:5101/api/meters/1/usage

# Replace the device of a meter
curl -X POST http://localhost:5101/api/meters/2/replace -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"finalValue":396,"serial":"SN-W-101-B","startValue":0,"installedOn":"'$TODAY'"}'

# Look at unusual usage and explain it
curl "http://localhost:5101/api/readings?needsReview=true"
curl -X POST http://localhost:5101/api/readings/26/review -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"note":"Building work"}'

# Open an account with a meter
curl -X POST http://localhost:5101/api/accounts -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"AC-201","name":"Account 005"}'
curl -X POST http://localhost:5101/api/accounts/5/meters -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"P-201","tariffId":1,"serial":"SN-P-201","startValue":0,"installedOn":"'$TODAY'"}'

# Bill what is due, and see the runs and invoices
curl -X POST http://localhost:5101/api/daily-checks -H "X-Actor: user1"
curl http://localhost:5101/api/billing-runs
curl "http://localhost:5101/api/invoices?accountId=1"
curl http://localhost:5101/api/invoices/export

# What happened to a meter
curl "http://localhost:5101/api/audit?entityType=Meter&entityId=2"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/accounts` | List (`search`, `status`, `isOverdue`, paging) |
| GET | `/api/accounts/{id}` | One account with its balance |
| GET | `/api/accounts/{id}/statement` | Invoices and payments with the balance after each (`from`, `to`) |
| GET | `/api/accounts/{id}/next-invoice` | What the next invoice would be with the readings so far |
| POST | `/api/accounts` | Open (`code`, `name`) |
| PUT | `/api/accounts/{id}` | Rename |
| POST | `/api/accounts/{id}/close` | Close |
| GET | `/api/meters` | List (`search`, `accountId`, `isActive`, paging) |
| GET | `/api/meters/{id}` | One meter with its devices and tariffs |
| GET | `/api/meters/{id}/usage` | Usage per month and the average per day |
| POST | `/api/accounts/{id}/meters` | Install (`code`, `tariffId`, `serial`, `startValue`, `installedOn`) |
| POST | `/api/meters/{id}/replace` | Mount another device (`finalValue`, `serial`, `startValue`, `installedOn`) |
| POST | `/api/meters/{id}/remove` | Remove with a final reading (`finalValue`, `removedOn`) |
| POST | `/api/meters/{id}/tariff` | Change to another tariff (`tariffId`, `from`) |
| POST | `/api/meters/{id}/readings` | Record a reading (`month`, `value`) |
| GET | `/api/readings` | List (`meterId`, `month`, `kind`, `needsReview`, paging) |
| GET | `/api/missing-readings` | Meters without a reading (`month`, by default the last one that is over, paging) |
| POST | `/api/readings/{id}/review` | Explain unusual usage (`note`) |
| GET | `/api/tariffs` | List (`search`, paging) |
| GET | `/api/tariffs/{id}` | One tariff with all its prices |
| POST | `/api/tariffs` | Create (`code`, `name`, `unit`, `from`, `monthlyCharge`, `blocks`) |
| PUT | `/api/tariffs/{id}` | Rename |
| POST | `/api/tariffs/{id}/prices` | New prices from a date (`from`, `monthlyCharge`, `blocks`) |
| DELETE | `/api/tariffs/{id}/prices/last` | Take back the last prices |
| GET | `/api/billing-runs` | List (paging) |
| POST | `/api/billing-runs` | Bill a month (`month`) |
| GET | `/api/invoices` | List (`search`, `accountId`, `month`, paging) |
| GET | `/api/invoices/{id}` | One invoice with its lines |
| GET | `/api/invoices/export` | The same list as CSV, without pages |
| GET | `/api/payments` | List (`accountId`, `status`, `from`, `to`, paging) |
| GET | `/api/payments/{id}` | One payment |
| POST | `/api/accounts/{id}/payments` | Receive a payment (`amount`, `receivedOn`, optional `reference`) |
| POST | `/api/payments/{id}/reverse` | Take back a payment (`reason`) |
| POST | `/api/daily-checks` | Do the work of the daily job now |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `reading_went_back`,
  `month_billed` or `meter_removed`.

## Project layout

```
src/
  domain/          Accounts, meters, readings, usage, tariffs, invoices, billing runs
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, daily job, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
