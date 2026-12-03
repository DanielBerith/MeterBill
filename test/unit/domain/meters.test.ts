import { describe, expect, it } from "vitest";
import { Meter } from "../../../src/domain/metering/meter.js";
import { account, brokenRule, meter, Now, on } from "../support/test-data.js";

describe("a meter", () => {
  const next = { serial: "SN-2", startValue: 50, installedOn: "2026-03-10" };

  it("keeps counting when its device is replaced", () => {
    const m = meter();
    expect(m.checkedTotal(1_250, 0, "2026-02-28")).toBe(250);
    m.replace(1_300, next, 250, Now);
    expect(m.deviceOn("2026-03-09")).toMatchObject({ from: 0, to: 300 });
    expect(m.deviceOn("2026-03-10")).toMatchObject({ from: 300, to: Infinity });
    expect(m.checkedTotal(80, 250, "2026-03-31")).toBe(330);
    expect([m.valueAt(250), m.valueAt(330)]).toEqual([1_250, 80]);
    expect(m.devices.map((device) => device.state.serial)).toEqual(["SN-1", "SN-2"]);
  });

  it("can't end below its last reading", () => {
    const m = meter();
    expect(() => m.replace(1_249, next, 250, Now)).toThrow("The last reading was 1250, so it can't be 1249 now.");
    expect(m.devices).toHaveLength(1);
    expect(brokenRule(() => m.replace(1_300, { ...next, installedOn: "2025-12-31" }, 250, Now))).toBe("before_installation");
    expect(brokenRule(() => m.replace(1_300, { ...next, installedOn: "2026-12-15" }, 250, Now))).toBe("date_in_future");
  });

  it.each([
    ["2025-12", 0],
    ["2026-01", 17],
    ["2026-02", 28],
    ["2026-03", 10],
    ["2026-04", 0],
  ])("from 15 January to 10 March was there for part of %s", (month, days) => {
    const m = meter("2026-01-15");
    m.remove("2026-03-10", Now);
    expect(m.daysIn(month)).toBe(days);
  });

  it("is removed once, after it was installed", () => {
    const m = meter();
    expect(brokenRule(() => m.remove("2025-12-31", Now))).toBe("before_installation");
    m.remove("2026-03-10", Now);
    for (const change of [() => m.remove("2026-03-11", Now), () => m.replace(1_300, next, 0, Now), () => m.changeTariff(4, "2026-04-01")]) {
      expect(brokenRule(change)).toBe("meter_removed");
    }
  });

  it("can get another tariff from a later date", () => {
    const m = meter();
    m.changeTariff(4, "2026-03-10");
    expect([m.tariffOn("2025-12-31"), m.tariffOn("2026-03-09"), m.tariffOn("2026-03-10")]).toEqual([undefined, 3, 4]);
    expect(brokenRule(() => m.changeTariff(3, "2026-03-10"))).toBe("tariff_order");
  });
});

describe("an account", () => {
  it("only gets meters while it is active", () => {
    const closed = account();
    expect(brokenRule(() => closed.close(1, Now))).toBe("meters_active");
    closed.close(0, Now);
    expect(closed.state).toMatchObject({ status: "Closed", closedOn: "2026-12-14" });
    expect(() => closed.close(0, Now)).toThrow("Account cannot move from Closed to Closed.");
    const device = { serial: "SN-1", startValue: 0, installedOn: "2026-03-01" };
    expect(brokenRule(() => Meter.install("P-2", closed, device, 3, Now))).toBe("account_closed");
  });

  it("announces that it is overdue once", () => {
    const late = account();
    late.setOverdue(0, Now);
    expect(late.dequeueEvents()).toEqual([]);
    late.setOverdue(25.5, Now);
    late.setOverdue(30, on("2026-12-15"));
    expect(late.dequeueEvents()).toEqual([{ type: "AccountOverdue", occurredAt: Now, accountId: 5, accountCode: "AC-1", amount: 25.5 }]);
    late.setOverdue(0, Now);
    late.setOverdue(10, Now);
    expect(late.dequeueEvents()).toHaveLength(1);
  });
});
