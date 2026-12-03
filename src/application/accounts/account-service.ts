import { z } from "zod";
import { Account, AccountStatuses, type AccountState } from "../../domain/accounts/account.js";
import { balanceOf, overdueOf, statementOf, type AccountTotals, type Statement } from "../../domain/billing/balance.js";
import { dateOf } from "../../domain/common/dates.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { periodOf, periodQuery, type Period } from "../common/period.js";
import { code, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";

const openRequest = object({ code: code(Account.CodeMaxLength), name: text(Account.NameMaxLength) });

const renameRequest = object({ name: text(Account.NameMaxLength) });

const accountQuery = z.object({
  search: query.text(),
  status: query.oneOf(AccountStatuses),
  isOverdue: query.boolean(),
  ...pagingShape,
});

export interface AccountDto extends Omit<AccountState, "version"> {
  /** What the account owes, or has left when it is negative. */
  balance: number;
  overdue: number;
}

export class AccountService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<AccountDto> {
    const filter = parse(accountQuery, input);
    return this.#uow.read((tx) => mapPage(tx.accounts.list(filter), (account) => accountDto(tx, account)));
  }

  get(id: number): AccountDto {
    return this.#uow.read((tx) => accountDto(tx, accountWith(tx, id)));
  }

  /** Invoices and payments of a period with the balance after each. */
  statement(id: number, input: unknown): Statement & Period {
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      const period = periodOf(request, tx.now);
      accountWith(tx, id);
      const invoices = tx.invoices.ofAccount(id).map((invoice) => invoice.state);
      const payments = tx.payments.ofAccount(id).map((payment) => payment.state);
      return { ...period, ...statementOf(invoices, payments, period.from, period.to) };
    });
  }

  open(actor: string, input: unknown): Promise<AccountDto> {
    const request = parse(openRequest, input);
    return this.#uow.write(actor, (tx) => {
      const account = Account.open(request.code, request.name, tx.now);
      if (tx.accounts.codeTaken(account.code)) {
        throw new ConflictError(`Account code ${account.code} is already in use.`);
      }
      tx.accounts.add(account);
      tx.save();
      return accountDto(tx, account);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<AccountDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (account) => account.rename(name));
  }

  close(actor: string, id: number): Promise<AccountDto> {
    return this.#change(actor, id, (account, tx) => account.close(tx.meters.countActive(id), tx.now));
  }

  #change(actor: string, id: number, change: (account: Account, tx: Tx) => void): Promise<AccountDto> {
    return this.#uow.write(actor, (tx) => {
      const account = accountWith(tx, id);
      change(account, tx);
      return accountDto(tx, account);
    });
  }
}

export function accountWith(tx: Tx, id: number): Account {
  return found(tx.accounts.get(id), "Account", id);
}

export function totalsOf(tx: Tx, accountId: number): AccountTotals {
  return tx.accounts.totals(dateOf(tx.now), accountId).get(accountId) ?? { invoiced: 0, due: 0, paid: 0 };
}

function accountDto(tx: Tx, account: Account): AccountDto {
  const { version: _version, ...state } = account.state;
  const totals = totalsOf(tx, account.id);
  return { ...state, id: account.id, balance: balanceOf(totals), overdue: overdueOf(totals) };
}
