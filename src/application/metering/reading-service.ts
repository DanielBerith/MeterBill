import { z } from "zod";
import { ensureNotBilled } from "../../domain/billing/billing-run.js";
import { dateOf } from "../../domain/common/dates.js";
import { monthOf, shiftMonth, type Month } from "../../domain/common/months.js";
import { Meter, UsageDecimals } from "../../domain/metering/meter.js";
import { Reading, ReadingKinds, type ReadingState } from "../../domain/metering/reading.js";
import { recordReading } from "../../domain/metering/usage.js";
import { accountWith } from "../accounts/account-service.js";
import { mapPage, pageOf, type Paged } from "../common/paging.js";
import { month, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { meterWith } from "./meter-service.js";

const recordRequest = object({ month: month(), value: number({ between: [0, Meter.MaxValue], decimals: UsageDecimals }) });

const reviewRequest = object({ note: text(Reading.NoteMaxLength) });

const readingQuery = z.object({
  meterId: query.id(),
  month: query.month(),
  kind: query.oneOf(ReadingKinds),
  needsReview: query.boolean(),
  ...pagingShape,
});

const missingQuery = z.object({ month: query.month(), ...pagingShape });

export interface ReadingDto extends Omit<ReadingState, "version" | "total"> {
  meterCode: string;
}

export interface MissingReadingDto {
  meterId: number;
  meterCode: string;
  accountCode: string;
  month: Month;
}

export class ReadingService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ReadingDto> {
    const filter = parse(readingQuery, input);
    return this.#uow.read((tx) => mapPage(tx.readings.list(filter), (reading) => readingDto(tx, reading)));
  }

  /** Meters without a reading for a month, by default the last one that is over. */
  missing(input: unknown): Paged<MissingReadingDto> {
    const { month: requested, ...page } = parse(missingQuery, input);
    return this.#uow.read((tx) => {
      const wanted = requested ?? shiftMonth(monthOf(dateOf(tx.now)), -1);
      const missing = tx.meters
        .presentIn(wanted)
        .filter((meter) => tx.readings.ofMeter(meter.id).every((reading) => reading.state.month !== wanted))
        .map((meter) => ({
          meterId: meter.id,
          meterCode: meter.code,
          accountCode: accountWith(tx, meter.state.accountId).code,
          month: wanted,
        }));
      return pageOf(missing, page);
    });
  }

  /** Records what a meter showed at the end of a month, or replaces that as long as the month isn't billed. */
  record(actor: string, meterId: number, input: unknown): Promise<ReadingDto> {
    const request = parse(recordRequest, input);
    return this.#uow.write(actor, (tx) => {
      ensureNotBilled(request.month, tx.billingRuns.lastMonth());
      const reading = recordReading(meterWith(tx, meterId), tx.readings.ofMeter(meterId), request.month, request.value, tx.actor, tx.now);
      if (reading.isNew) {
        tx.readings.add(reading);
      }
      tx.save();
      return readingDto(tx, reading);
    });
  }

  review(actor: string, id: number, input: unknown): Promise<ReadingDto> {
    const { note } = parse(reviewRequest, input);
    return this.#uow.write(actor, (tx) => {
      const reading = found(tx.readings.get(id), "Reading", id);
      reading.review(note);
      return readingDto(tx, reading);
    });
  }
}

function readingDto(tx: Tx, reading: Reading): ReadingDto {
  const { version: _version, total: _total, ...state } = reading.state;
  return { ...state, id: reading.id, meterCode: meterWith(tx, state.meterId).code };
}
