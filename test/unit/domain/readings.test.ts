import { describe, expect, it } from "vitest";
import { averagePerDay, estimateReading, isUnusualUsage, spreadUsage } from "../../../src/domain/metering/usage.js";
import { brokenRule, history, meter, Now, record } from "../support/test-data.js";

describe("a reading", () => {
  it("gives the usage of its month", () => {
    const readings = history(meter(), 1_310, 1_590);
    expect(readings.map(({ state }) => [state.month, state.kind, state.usage, state.total])).toEqual([
      ["2026-01", "Actual", 310, 310],
      ["2026-02", "Actual", 280, 590],
    ]);
  });

  it("can't go backwards", () => {
    const m = meter();
    const readings = history(m, 1_310);
    expect(() => record(m, readings, "2026-02", 1_309)).toThrow("The last reading was 1310, so it can't be 1309 now.");
    expect(record(m, readings, "2026-02", 1_310).state.usage).toBe(0);
  });

  it("goes on after a replacement", () => {
    const m = meter();
    const readings = history(m, 1_310);
    m.replace(1_400, { serial: "SN-2", startValue: 5, installedOn: "2026-02-10" }, 310, Now);
    expect(brokenRule(() => record(m, readings, "2026-02", 4))).toBe("reading_went_back");
    expect(record(m, readings, "2026-02", 195).state).toMatchObject({ value: 195, usage: 280, total: 590 });
  });

  it("is from the device that was there when the month ended", () => {
    const m = meter();
    const readings = history(m, 1_310);
    m.replace(1_600, { serial: "SN-2", startValue: 0, installedOn: "2026-03-03" }, 310, Now);
    expect(() => record(m, readings, "2026-02", 1_601)).toThrow("The device showed 1600 when it was replaced, so it can't be 1601 before.");
    readings.push(record(m, readings, "2026-02", 1_590));
    expect(readings[1]?.state).toMatchObject({ value: 1_590, usage: 280 });
    expect(record(m, readings, "2026-03", 290).state).toMatchObject({ value: 290, usage: 300 });
  });

  it("is for the next month, or replaces the last one", () => {
    const m = meter();
    const readings = history(m, 1_310, 1_590);
    expect(() => record(m, readings, "2026-04", 1_900)).toThrow("The next reading of meter P-1 is for 2026-03.");
    expect(brokenRule(() => record(m, readings, "2026-01", 1_300))).toBe("month_out_of_order");
    expect(brokenRule(() => record(m, readings, "2027-01", 1_900))).toBe("month_in_future");
    expect(brokenRule(() => record(m, readings, "2025-12", 1_900))).toBe("meter_not_present");
    expect(record(m, readings, "2026-02", 1_500)).toBe(readings[1]);
    expect(readings[1]?.state).toMatchObject({ value: 1_500, usage: 190 });
  });
});

describe("an estimate", () => {
  it("uses the average of the months before it", () => {
    const m = meter();
    const readings = history(m, 1_310, 1_590, null);
    expect(averagePerDay(m, readings)).toBe(10);
    expect(readings[2]?.state).toMatchObject({ kind: "Estimated", usage: 310, estimatedUsage: 310, value: 1_900 });
    expect(readings[2]?.dequeueEvents()).toEqual([
      { type: "ReadingMissing", occurredAt: Now, meterId: 7, meterCode: "P-1", month: "2026-03", estimatedUsage: 310 },
    ]);
  });

  it("is nothing for a meter without history", () => {
    expect(estimateReading(meter(), [], "2026-01", "user1", Now).state.usage).toBe(0);
  });

  it("is at least what a replaced device counted", () => {
    const m = meter();
    const readings = history(m, 1_310);
    m.replace(1_900, { serial: "SN-2", startValue: 0, installedOn: "2026-02-10" }, 310, Now);
    expect(estimateReading(m, readings, "2026-02", "user1", Now).state).toMatchObject({ usage: 590, value: 0 });
  });

  it("is at most what a device counted before it was replaced", () => {
    const m = meter();
    const readings = history(m, 1_310);
    m.replace(1_400, { serial: "SN-2", startValue: 0, installedOn: "2026-03-01" }, 310, Now);
    expect(estimateReading(m, readings, "2026-02", "user1", Now).state.usage).toBe(90);
  });

  it("is corrected by the next actual reading", () => {
    const m = meter();
    const readings = history(m, 1_310, null, null, 2_200);
    expect(readings.map(({ state }) => [state.kind, state.usage, state.estimatedUsage, state.correctedIn])).toEqual([
      ["Actual", 310, null, null],
      ["Corrected", 280, 280, "2026-04"],
      ["Corrected", 310, 310, "2026-04"],
      ["Actual", 300, null, null],
    ]);
  });

  it("may have been too high", () => {
    const m = meter();
    const readings = history(m, 1_310, null);
    const actual = record(m, readings, "2026-03", 1_428);
    expect([readings[1]?.state.usage, actual.state.usage]).toEqual([56, 62]);
    expect(readings[1]?.state).toMatchObject({ value: 1_366, total: 366, estimatedUsage: 280 });
  });

  it("is corrected again when the actual reading is", () => {
    const m = meter();
    const readings = history(m, 1_310, null, 1_428);
    record(m, readings, "2026-03", 1_900);
    expect(readings.map(({ state }) => state.usage)).toEqual([310, 280, 310]);
    expect(readings[1]?.state.estimatedUsage).toBe(280);
  });
});

describe("usage", () => {
  it("is divided over months by their days, without losing any", () => {
    const parts = spreadUsage(100, meter(), ["2026-01", "2026-02", "2026-03"]);
    expect(parts).toEqual([34.444, 31.111, 34.445]);
  });

  it.each([
    [20.1, true],
    [20, false],
    [2.5, false],
    [2.4, true],
  ])("of %d a day with an average of 10: unusual is %s", (usage, unusual) => {
    expect(isUnusualUsage(usage, 10)).toBe(unusual);
  });

  it("is flagged once there are three months to compare with", () => {
    const m = meter();
    const readings = history(m, 1_310, 2_310, 2_620);
    expect(readings.map((reading) => reading.state.isUnusual)).toEqual([false, false, false]);
    const high = record(m, readings, "2026-04", 4_000);
    expect(high.state.isUnusual).toBe(true);
    expect(high.dequeueEvents()).toMatchObject([{ type: "UnusualUsage", meterCode: "P-1", month: "2026-04", usage: 1_380 }]);
    high.review(" Building work ");
    expect(high.state.reviewNote).toBe("Building work");
    expect(brokenRule(() => readings[0]?.review("Nothing"))).toBe("not_unusual");
  });
});
