import { z } from "zod";
import { ensureNotBilled } from "../../domain/billing/billing-run.js";
import type { DateOnly } from "../../domain/common/dates.js";
import { monthOf, type Month } from "../../domain/common/months.js";
import { round } from "../../domain/common/numbers.js";
import { Meter, UsageDecimals, type DeviceState, type MeterState, type TariffChoiceState } from "../../domain/metering/meter.js";
import type { ReadingKind } from "../../domain/metering/reading.js";
import { averagePerDay, lastActualTotal, nextReadingMonth, recordReading } from "../../domain/metering/usage.js";
import { accountWith } from "../accounts/account-service.js";
import { tariffWith } from "../billing/tariff-service.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, date, id, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";

const value = number({ between: [0, Meter.MaxValue], decimals: UsageDecimals });

const device = { serial: text(Meter.CodeMaxLength), startValue: value, installedOn: date() };

const installRequest = object({ code: code(Meter.CodeMaxLength), tariffId: id(), ...device });

const replaceRequest = object({ finalValue: value, ...device });

const removeRequest = object({ finalValue: value, removedOn: date() });

const tariffRequest = object({ tariffId: id(), from: date() });

const meterQuery = z.object({ search: query.text(), accountId: query.id(), isActive: query.boolean(), ...pagingShape });

export interface MeterDto extends Omit<MeterState, "version"> {
  accountCode: string;
  devices: Omit<DeviceState, "offset">[];
  tariffs: (TariffChoiceState & { tariffCode: string })[];
}

export interface UsageDto {
  meterId: number;
  averagePerDay: number;
  /** The month for which the next reading is, or null after the meter was removed. */
  nextReading: Month | null;
  months: { month: Month; kind: ReadingKind; usage: number; perDay: number }[];
}

export class MeterService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<MeterDto> {
    const filter = parse(meterQuery, input);
    return this.#uow.read((tx) => mapPage(tx.meters.list(filter), (meter) => meterDto(tx, meter)));
  }

  get(id: number): MeterDto {
    return this.#uow.read((tx) => meterDto(tx, meterWith(tx, id)));
  }

  usage(id: number): UsageDto {
    return this.#uow.read((tx) => {
      const meter = meterWith(tx, id);
      const readings = tx.readings.ofMeter(id);
      const next = nextReadingMonth(meter, readings);
      return {
        meterId: id,
        averagePerDay: round(averagePerDay(meter, readings), UsageDecimals),
        nextReading: meter.daysIn(next) > 0 ? next : null,
        months: readings.map(({ state: { month, kind, usage } }) => ({
          month,
          kind,
          usage,
          perDay: round(usage / meter.daysIn(month), UsageDecimals),
        })),
      };
    });
  }

  install(actor: string, accountId: number, input: unknown): Promise<MeterDto> {
    const { tariffId, ...request } = parse(installRequest, input);
    return this.#uow.write(actor, (tx) => {
      checkTariff(tx, tariffId, request.installedOn);
      const meter = Meter.install(request.code, accountWith(tx, accountId), request, tariffId, tx.now);
      if (tx.meters.codeTaken(meter.code)) {
        throw new ConflictError(`Meter code ${meter.code} is already in use.`);
      }
      tx.meters.add(meter);
      tx.save();
      return meterDto(tx, meter);
    });
  }

  /** Mounts another device. What the old one still counted is billed with the next reading. */
  replace(actor: string, id: number, input: unknown): Promise<MeterDto> {
    const { finalValue, ...next } = parse(replaceRequest, input);
    return this.#change(actor, id, (meter, tx) => {
      ensureNotBilled(monthOf(next.installedOn), tx.billingRuns.lastMonth());
      meter.replace(finalValue, next, lastActualTotal(tx.readings.ofMeter(id)), tx.now);
    });
  }

  /** Ends the meter with its final reading. */
  remove(actor: string, id: number, input: unknown): Promise<MeterDto> {
    const { finalValue, removedOn } = parse(removeRequest, input);
    return this.#change(actor, id, (meter, tx) => {
      const last = monthOf(removedOn);
      ensureNotBilled(last, tx.billingRuns.lastMonth());
      meter.remove(removedOn, tx.now);
      const reading = recordReading(meter, tx.readings.ofMeter(id), last, finalValue, tx.actor, tx.now);
      if (reading.isNew) {
        tx.readings.add(reading);
      }
    });
  }

  changeTariff(actor: string, id: number, input: unknown): Promise<MeterDto> {
    const { tariffId, from } = parse(tariffRequest, input);
    return this.#change(actor, id, (meter, tx) => {
      checkTariff(tx, tariffId, from);
      meter.changeTariff(tariffId, from);
    });
  }

  #change(actor: string, id: number, change: (meter: Meter, tx: Tx) => void): Promise<MeterDto> {
    return this.#uow.write(actor, (tx) => {
      const meter = meterWith(tx, id);
      change(meter, tx);
      tx.save();
      return meterDto(tx, meter);
    });
  }
}

/** The tariff needs prices on that date, and its month can't be billed yet. */
function checkTariff(tx: Tx, tariffId: number, from: DateOnly): void {
  ensureNotBilled(monthOf(from), tx.billingRuns.lastMonth());
  tariffWith(tx, tariffId).pricesOn(from);
}

export function meterWith(tx: Tx, id: number): Meter {
  return found(tx.meters.get(id), "Meter", id);
}

function meterDto(tx: Tx, meter: Meter): MeterDto {
  const { version: _version, ...state } = meter.state;
  return {
    ...state,
    id: meter.id,
    accountCode: accountWith(tx, state.accountId).code,
    devices: meter.devices.map(({ state: { offset: _offset, ...shown } }) => shown),
    tariffs: meter.tariffs.map((choice) => ({ ...choice.state, tariffCode: tariffWith(tx, choice.state.tariffId).code })),
  };
}
