import { dateOf, daysBetween, maxDate, minDate, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { firstDay, lastDay, monthOf, type Month } from "../common/months.js";
import { round } from "../common/numbers.js";
import type { Account } from "../accounts/account.js";

export const UsageDecimals = 3;

export interface MeterState {
  id: number;
  version: number;
  code: string;
  accountId: number;
  installedOn: DateOnly;
  removedOn: DateOnly | null;
}

export interface NewDevice {
  serial: string;
  startValue: number;
  installedOn: DateOnly;
}

export interface DeviceState extends NewDevice {
  /** Turns a value on this device into everything used since the first device was installed. */
  offset: number;
}

/** One of the devices that were mounted for a meter. */
export class Device extends Entity {
  readonly state: Readonly<DeviceState>;

  constructor(id: number, state: DeviceState) {
    super(id);
    this.state = state;
  }
}

export interface TariffChoiceState {
  tariffId: number;
  from: DateOnly;
}

export class TariffChoice extends Entity {
  readonly state: Readonly<TariffChoiceState>;

  constructor(id: number, state: TariffChoiceState) {
    super(id);
    this.state = state;
  }
}

/** A place where usage is measured. It stays the same when its device is replaced. */
export class Meter extends AggregateRoot {
  static readonly CodeMaxLength = 30;
  static readonly MaxValue = 10_000_000;

  readonly state: Readonly<MeterState>;
  readonly #state: MeterState;
  readonly #devices: Device[];
  readonly #tariffs: TariffChoice[];

  private constructor(state: MeterState, devices: readonly Device[], tariffs: readonly TariffChoice[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#devices = [...devices];
    this.#tariffs = [...tariffs];
  }

  static install(code: string, account: Account, device: NewDevice, tariffId: number, now: Date): Meter {
    account.ensureActive();
    ensureNotInFuture(device.installedOn, now);
    const { installedOn } = device;
    return new Meter(
      {
        id: 0,
        version: 0,
        code: Guard.code(code, "Code", Meter.CodeMaxLength),
        accountId: account.id,
        installedOn,
        removedOn: null,
      },
      [new Device(0, mounted(device, 0))],
      [new TariffChoice(0, { tariffId, from: installedOn })],
    );
  }

  static restore(state: MeterState, devices: readonly Device[], tariffs: readonly TariffChoice[]): Meter {
    return new Meter(state, devices, tariffs);
  }

  get code(): string {
    return this.#state.code;
  }

  get devices(): readonly Device[] {
    return this.#devices;
  }

  get tariffs(): readonly TariffChoice[] {
    return this.#tariffs;
  }

  /** What the device that was there showed when <total> was used. */
  valueAt(total: number): number {
    const device = this.#devices.findLast(({ state }) => startTotal(state) <= total)?.state;
    return round(total - (device ?? this.#device).offset, UsageDecimals);
  }

  /** The device of a day, with everything that was used before it was mounted and after it was replaced. */
  deviceOn(date: DateOnly): { offset: number; from: number; to: number } {
    const index = Math.max(
      this.#devices.findLastIndex((device) => device.state.installedOn <= date),
      0,
    );
    const device = this.#devices[index]?.state ?? this.#device;
    const next = this.#devices[index + 1]?.state;
    return { offset: device.offset, from: startTotal(device), to: next ? startTotal(next) : Infinity };
  }

  tariffOn(date: DateOnly): number | undefined {
    return this.#tariffs.findLast((choice) => choice.state.from <= date)?.state.tariffId;
  }

  /** The days of a month that the meter was there, or null when it wasn't. */
  periodIn(month: Month): { from: DateOnly; to: DateOnly } | null {
    const { installedOn, removedOn } = this.#state;
    const from = maxDate(firstDay(month), installedOn);
    const to = minDate(lastDay(month), removedOn ?? lastDay(month));
    return from <= to ? { from, to } : null;
  }

  daysIn(month: Month): number {
    const period = this.periodIn(month);
    return period ? daysBetween(period.from, period.to) + 1 : 0;
  }

  /** <lastTotal> is what was used at the last actual reading. */
  replace(finalValue: number, device: NewDevice, lastTotal: number, now: Date): void {
    this.ensureActive();
    ensureNotInFuture(device.installedOn, now);
    if (device.installedOn < this.#device.installedOn) {
      throw new BusinessRuleError("before_installation", `The present device was installed on ${this.#device.installedOn}.`);
    }
    const total = this.checkedTotal(finalValue, lastTotal, device.installedOn);
    this.#devices.push(new Device(0, mounted(device, total)));
  }

  remove(removedOn: DateOnly, now: Date): void {
    this.ensureActive();
    ensureNotInFuture(removedOn, now);
    if (removedOn < this.#device.installedOn) {
      throw new BusinessRuleError("before_installation", `The present device was installed on ${this.#device.installedOn}.`);
    }
    this.#state.removedOn = removedOn;
  }

  changeTariff(tariffId: number, from: DateOnly): void {
    this.ensureActive();
    const last = this.#tariffs.at(-1)?.state;
    if (last && from <= last.from) {
      throw new BusinessRuleError("tariff_order", `The meter already has a tariff from ${last.from}; a new one has to start later.`);
    }
    this.#tariffs.push(new TariffChoice(0, { tariffId, from }));
  }

  /** Everything used when the device of that day showed <value>, which can't be less than at the last actual reading. */
  checkedTotal(value: number, lastTotal: number, date: DateOnly): number {
    const { offset, from, to } = this.deviceOn(date);
    const total = round(Guard.range(value, "Value", 0, Meter.MaxValue) + offset, UsageDecimals);
    const lowest = Math.max(lastTotal, from);
    if (total < lowest) {
      const last = round(lowest - offset, UsageDecimals);
      throw new BusinessRuleError("reading_went_back", `The last reading was ${last}, so it can't be ${value} now.`);
    }
    if (total > to) {
      const final = round(to - offset, UsageDecimals);
      throw new BusinessRuleError("reading_too_high", `The device showed ${final} when it was replaced, so it can't be ${value} before.`);
    }
    return total;
  }

  ensureActive(): void {
    const { removedOn } = this.#state;
    if (removedOn !== null) {
      throw new BusinessRuleError("meter_removed", `Meter ${this.code} was removed on ${removedOn}.`);
    }
  }

  get #device(): DeviceState {
    const device = this.#devices.at(-1);
    if (!device) {
      throw new Error(`Meter ${this.code} has no device.`);
    }
    return device.state;
  }
}

function startTotal({ startValue, offset }: DeviceState): number {
  return round(startValue + offset, UsageDecimals);
}

function mounted(device: NewDevice, total: number): DeviceState {
  const startValue = Guard.range(device.startValue, "Start value", 0, Meter.MaxValue);
  return {
    serial: Guard.text(device.serial, "Serial", Meter.CodeMaxLength),
    startValue,
    installedOn: device.installedOn,
    offset: round(total - startValue, UsageDecimals),
  };
}

function ensureNotInFuture(date: DateOnly, now: Date): void {
  if (date > dateOf(now)) {
    throw new BusinessRuleError("date_in_future", `${date} is still to come.`);
  }
}

export function firstMonthOf(meter: Meter): Month {
  return monthOf(meter.state.installedOn);
}
