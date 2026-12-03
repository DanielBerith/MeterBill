import { z } from "zod";
import { ensureNotBilled } from "../../domain/billing/billing-run.js";
import { Tariff, type PricesState, type TariffState } from "../../domain/billing/tariff.js";
import { monthOf } from "../../domain/common/months.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, date, list, number, object, optionalNumber, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";

const prices = {
  from: date(),
  monthlyCharge: number({ between: [0, Tariff.MaxPrice], decimals: 2 }),
  blocks: list(
    object({ upTo: optionalNumber({ min: 0, max: 10_000_000 }), price: number({ between: [0, Tariff.MaxPrice], decimals: 5 }) }),
    { min: 1, max: Tariff.MaxBlocks, minMessage: "Give at least one block.", noun: "blocks" },
  ),
};

const createRequest = object({
  code: code(Tariff.CodeMaxLength),
  name: text(Tariff.NameMaxLength),
  unit: text(Tariff.UnitMaxLength),
  ...prices,
});

const renameRequest = object({ name: text(Tariff.NameMaxLength) });

const pricesRequest = object(prices);

const tariffQuery = z.object({ search: query.text(), ...pagingShape });

export interface TariffDto extends Omit<TariffState, "version"> {
  prices: PricesState[];
}

export class TariffService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<TariffDto> {
    const filter = parse(tariffQuery, input);
    return this.#uow.read((tx) => mapPage(tx.tariffs.list(filter), tariffDto));
  }

  get(id: number): TariffDto {
    return this.#uow.read((tx) => tariffDto(tariffWith(tx, id)));
  }

  create(actor: string, input: unknown): Promise<TariffDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const tariff = Tariff.create(request.code, request.name, request.unit, request);
      if (tx.tariffs.codeTaken(tariff.code)) {
        throw new ConflictError(`Tariff code ${tariff.code} is already in use.`);
      }
      tx.tariffs.add(tariff);
      tx.save();
      return tariffDto(tariff);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<TariffDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (tariff) => tariff.rename(name));
  }

  /** New prices from a date in a month that wasn't billed yet. */
  addPrices(actor: string, id: number, input: unknown): Promise<TariffDto> {
    const request = parse(pricesRequest, input);
    return this.#change(actor, id, (tariff, tx) => {
      ensureNotBilled(monthOf(request.from), tx.billingRuns.lastMonth());
      tariff.addPrices(request);
    });
  }

  removeLastPrices(actor: string, id: number): Promise<TariffDto> {
    return this.#change(actor, id, (tariff, tx) => {
      const { from } = tariff.removeLastPrices();
      ensureNotBilled(monthOf(from), tx.billingRuns.lastMonth());
    });
  }

  #change(actor: string, id: number, change: (tariff: Tariff, tx: Tx) => void): Promise<TariffDto> {
    return this.#uow.write(actor, (tx) => {
      const tariff = tariffWith(tx, id);
      change(tariff, tx);
      return tariffDto(tariff);
    });
  }
}

export function tariffWith(tx: Tx, id: number): Tariff {
  return found(tx.tariffs.get(id), "Tariff", id);
}

function tariffDto(tariff: Tariff): TariffDto {
  const { version: _version, ...state } = tariff.state;
  return { ...state, id: tariff.id, prices: tariff.prices.map((part) => part.state) };
}
