import type { DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

/** The price per unit for usage up to a monthly limit. The last block has no limit. */
export interface UsageBlock {
  upTo: number | null;
  price: number;
}

export interface PricesState {
  from: DateOnly;
  monthlyCharge: number;
  blocks: readonly UsageBlock[];
}

/** What a tariff costs from a date until the next prices start. */
export class Prices extends Entity {
  readonly state: Readonly<PricesState>;

  constructor(id: number, state: PricesState) {
    super(id);
    this.state = state;
  }
}

export interface TariffState {
  id: number;
  version: number;
  code: string;
  name: string;
  unit: string;
}

export class Tariff extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly UnitMaxLength = 10;
  static readonly MaxBlocks = 20;
  static readonly MaxPrice = 100_000;

  readonly state: Readonly<TariffState>;
  readonly #state: TariffState;
  readonly #prices: Prices[];

  private constructor(state: TariffState, prices: readonly Prices[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#prices = [...prices];
  }

  static create(code: string, name: string, unit: string, prices: PricesState): Tariff {
    return new Tariff(
      {
        id: 0,
        version: 0,
        code: Guard.code(code, "Code", Tariff.CodeMaxLength),
        name: Guard.text(name, "Name", Tariff.NameMaxLength),
        unit: Guard.text(unit, "Unit", Tariff.UnitMaxLength),
      },
      [new Prices(0, checked(prices))],
    );
  }

  static restore(state: TariffState, prices: readonly Prices[]): Tariff {
    return new Tariff(state, prices);
  }

  get code(): string {
    return this.#state.code;
  }

  get prices(): readonly Prices[] {
    return this.#prices;
  }

  rename(name: string): void {
    this.#state.name = Guard.text(name, "Name", Tariff.NameMaxLength);
  }

  pricesOn(date: DateOnly): Prices {
    const prices = this.#prices.findLast((candidate) => candidate.state.from <= date);
    if (!prices) {
      throw new BusinessRuleError("no_prices", `Tariff ${this.code} has no prices on ${date}.`);
    }
    return prices;
  }

  addPrices(prices: PricesState): void {
    const last = this.#prices.at(-1)?.state.from;
    if (last !== undefined && prices.from <= last) {
      throw new BusinessRuleError("prices_order", `The last prices start on ${last}; new ones have to start later.`);
    }
    this.#prices.push(new Prices(0, checked(prices)));
  }

  /** Takes back the last prices, as long as earlier ones remain. */
  removeLastPrices(): PricesState {
    const last = this.#prices.at(-1);
    if (!last || this.#prices.length === 1) {
      throw new BusinessRuleError("only_prices", `These are the only prices of tariff ${this.code}.`);
    }
    this.#prices.pop();
    return last.state;
  }
}

function checked({ from, monthlyCharge, blocks }: PricesState): PricesState {
  blocks.forEach((block, i) => {
    const isLast = i === blocks.length - 1;
    const previous = blocks[i - 1]?.upTo ?? 0;
    if (isLast ? block.upTo !== null : block.upTo === null || block.upTo <= previous) {
      throw new BusinessRuleError("blocks_order", "Every block needs a higher limit than the one before it, and the last block none.");
    }
  });
  if (blocks.length === 0) {
    throw new BusinessRuleError("no_blocks", "A tariff needs at least one block.");
  }
  return {
    from,
    monthlyCharge: Guard.range(monthlyCharge, "Monthly charge", 0, Tariff.MaxPrice),
    blocks: blocks.map(({ upTo, price }) => ({ upTo, price: Guard.range(price, "Price", 0, Tariff.MaxPrice) })),
  };
}
