import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import type { Month } from "../common/months.js";
import type { Meter } from "./meter.js";

/** An estimate becomes corrected once an actual reading tells what was really used. */
export const ReadingKinds = ["Actual", "Estimated", "Corrected"] as const;
export type ReadingKind = (typeof ReadingKinds)[number];

export interface ReadingState {
  id: number;
  version: number;
  meterId: number;
  month: Month;
  kind: ReadingKind;
  /** What the device showed at the end of the month. */
  value: number;
  /** Everything used since the meter was installed, also with earlier devices. */
  total: number;
  usage: number;
  /** The usage that was billed before the real one was known. */
  estimatedUsage: number | null;
  /** The month of the actual reading that corrected this one. */
  correctedIn: Month | null;
  isUnusual: boolean;
  reviewNote: string | null;
  recordedOn: DateOnly;
  recordedBy: string;
}

export interface Measurement {
  value: number;
  total: number;
  usage: number;
  isUnusual: boolean;
}

export interface ReadingMissing extends DomainEvent {
  readonly type: "ReadingMissing";
  readonly meterId: number;
  readonly meterCode: string;
  readonly month: Month;
  readonly estimatedUsage: number;
}

export interface UnusualUsage extends DomainEvent {
  readonly type: "UnusualUsage";
  readonly meterId: number;
  readonly meterCode: string;
  readonly month: Month;
  readonly usage: number;
}

export class Reading extends AggregateRoot {
  static readonly NoteMaxLength = 300;

  readonly state: Readonly<ReadingState>;
  readonly #state: ReadingState;

  private constructor(state: ReadingState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static actual(meter: Meter, month: Month, measured: Measurement, actor: string, now: Date): Reading {
    const reading = new Reading(newState(meter, month, "Actual", measured, actor, now));
    reading.#reportUnusual(meter, now);
    return reading;
  }

  static estimate(meter: Meter, month: Month, usage: number, total: number, actor: string, now: Date): Reading {
    const measured = { value: meter.valueAt(total), total, usage, isUnusual: false };
    const reading = new Reading({ ...newState(meter, month, "Estimated", measured, actor, now), estimatedUsage: usage });
    reading.raise((): ReadingMissing => ({
      type: "ReadingMissing",
      occurredAt: now,
      meterId: meter.id,
      meterCode: meter.code,
      month,
      estimatedUsage: usage,
    }));
    return reading;
  }

  static restore(state: ReadingState): Reading {
    return new Reading(state);
  }

  /** Replaces an actual reading by a better one. */
  revise(meter: Meter, measured: Measurement, actor: string, now: Date): void {
    const { value, total, usage, isUnusual } = measured;
    Object.assign(this.#state, { value, total, usage, isUnusual, reviewNote: null, recordedOn: dateOf(now), recordedBy: actor });
    this.#reportUnusual(meter, now);
  }

  /** Puts what was really used in the place of an estimate. */
  correct(usage: number, total: number, value: number, correctedIn: Month): void {
    Object.assign(this.#state, { kind: "Corrected", usage, total, value, correctedIn });
  }

  review(note: string): void {
    const reviewNote = Guard.text(note, "Note", Reading.NoteMaxLength);
    if (!this.#state.isUnusual) {
      throw new BusinessRuleError("not_unusual", "Only a reading with unusual usage needs a review.");
    }
    this.#state.reviewNote = reviewNote;
  }

  #reportUnusual(meter: Meter, now: Date): void {
    const { isUnusual, month, usage } = this.#state;
    if (isUnusual) {
      this.raise((): UnusualUsage => ({
        type: "UnusualUsage",
        occurredAt: now,
        meterId: meter.id,
        meterCode: meter.code,
        month,
        usage,
      }));
    }
  }
}

function newState(meter: Meter, month: Month, kind: ReadingKind, measured: Measurement, actor: string, now: Date): ReadingState {
  const { value, total, usage, isUnusual } = measured;
  return {
    id: 0,
    version: 0,
    meterId: meter.id,
    month,
    kind,
    value,
    total,
    usage,
    estimatedUsage: null,
    correctedIn: null,
    isUnusual,
    reviewNote: null,
    recordedOn: dateOf(now),
    recordedBy: actor,
  };
}
