import { SystemActor, type Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf } from "../../domain/common/dates.js";
import { firstDay, lastDay, monthOf, shiftMonth } from "../../domain/common/months.js";
import { ManualClock } from "../time/clocks.js";

const clerk = "user1";
const reader = "user2";

/** Replays eight months of readings, invoices and payments, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).accounts.list({}).totalCount > 0) {
    return false;
  }
  const current = monthOf(dateOf(clock.now()));
  const monthAgo = (months: number) => shiftMonth(current, -months);
  const past = new ManualClock(atTime(firstDay(monthAgo(8)), 8));
  const { accounts, payments, tariffs, meters, readings, billing } = servicesAt(past);

  const power = await tariffs.create(clerk, {
    code: "POWER",
    name: "Electricity, households",
    unit: "kWh",
    from: firstDay(monthAgo(12)),
    monthlyCharge: 9.5,
    blocks: [{ upTo: 150, price: 0.18 }, { upTo: 400, price: 0.24 }, { price: 0.31 }],
  });
  const water = await tariffs.create(clerk, {
    code: "WATER",
    name: "Water",
    unit: "m3",
    from: firstDay(monthAgo(12)),
    monthlyCharge: 4,
    blocks: [{ upTo: 10, price: 1.1 }, { price: 1.95 }],
  });
  await tariffs.addPrices(clerk, power.id, {
    from: addDays(firstDay(monthAgo(3)), 15),
    monthlyCharge: 10.5,
    blocks: [{ upTo: 150, price: 0.2 }, { upTo: 400, price: 0.26 }, { price: 0.33 }],
  });

  const install = async (accountId: number, code: string, tariffId: number, startValue: number) => {
    const meter = await meters.install(clerk, accountId, {
      code,
      tariffId,
      serial: `SN-${code}`,
      startValue,
      installedOn: dateOf(past.now()),
    });
    return { id: meter.id, value: startValue };
  };
  const [first, second, third, fourth] = [
    await accounts.open(clerk, { code: "AC-101", name: "Account 001" }),
    await accounts.open(clerk, { code: "AC-102", name: "Account 002" }),
    await accounts.open(clerk, { code: "AC-103", name: "Account 003" }),
    await accounts.open(clerk, { code: "AC-104", name: "Account 004" }),
  ];
  const homePower = await install(first.id, "P-101", power.id, 5_200);
  const homeWater = await install(first.id, "W-101", water.id, 310);
  const shopPower = await install(second.id, "P-102", power.id, 88_000);
  const flatPower = await install(third.id, "P-103", power.id, 0);
  const oldWater = await install(fourth.id, "W-104", water.id, 1_004);

  const read = async (meter: { id: number; value: number }, month: string, usage: number | null) => {
    if (usage !== null) {
      meter.value += usage;
      await readings.record(reader, meter.id, { month, value: meter.value });
    }
  };
  const usages = {
    home: [210, 198, 225, 240, 231, 219, 205, 214],
    water: [9, 11, 12, 8, null, null, 34, 10],
    shop: [610, 590, 640, 655, 630, 1_720, 640, 625],
    flat: [95, 102, 88, 97, 104, 92, null, null],
  };
  const readAll = async (index: number) => {
    const month = monthAgo(8 - index);
    await read(homePower, month, usages.home[index] ?? null);
    await read(homeWater, month, usages.water[index] ?? null);
    await read(shopPower, month, usages.shop[index] ?? null);
    await read(flatPower, month, usages.flat[index] ?? null);
  };
  for (let index = 0; index < 7; index += 1) {
    const month = monthAgo(8 - index);
    past.set(atTime(addDays(lastDay(month), 1), 7));
    await readAll(index);
    if (index < 3) {
      await read(oldWater, month, 6);
    }
    past.set(atTime(addDays(lastDay(month), 5), 7));
    await billing.dailyCheck(SystemActor);
    past.set(atTime(addDays(lastDay(month), 15), 10));
    for (const account of [first, second, ...(index < 4 ? [third] : []), fourth]) {
      const { balance } = accounts.get(account.id);
      if (balance > 0) {
        await payments.receive(clerk, account.id, { amount: balance, receivedOn: dateOf(past.now()), reference: `Transfer ${month}` });
      }
    }
    if (index === 2) {
      await meters.remove(reader, oldWater.id, { finalValue: oldWater.value + 2, removedOn: dateOf(past.now()) });
      await accounts.close(clerk, fourth.id);
    }
    if (index === 3) {
      await meters.replace(reader, homePower.id, {
        finalValue: homePower.value + 110,
        serial: "SN-P-101-B",
        startValue: 0,
        installedOn: dateOf(past.now()),
      });
      homePower.value = -110;
    }
  }
  const returned = payments.list({ accountId: second.id }).items[0];
  await payments.reverse(clerk, returned?.id ?? 0, { reason: "Returned by the bank" });
  past.set(clock.now());
  await readAll(7);
  await billing.dailyCheck(SystemActor);
  return true;
}
