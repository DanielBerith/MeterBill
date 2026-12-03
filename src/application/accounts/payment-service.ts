import { z } from "zod";
import { overdueOf } from "../../domain/billing/balance.js";
import { Payment, PaymentStatuses, type PaymentState } from "../../domain/billing/payment.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, date, number, object, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { accountWith, totalsOf } from "./account-service.js";

const receiveRequest = object({
  amount: number({ min: 0, max: Payment.MaxAmount, decimals: 2 }),
  receivedOn: date(),
  reference: optionalText(Payment.TextMaxLength),
});

const reverseRequest = object({ reason: text(Payment.TextMaxLength) });

const paymentQuery = z
  .object({
    accountId: query.id(),
    status: query.oneOf(PaymentStatuses),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export type PaymentDto = Omit<PaymentState, "version">;

export class PaymentService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<PaymentDto> {
    const filter = parse(paymentQuery, input);
    return this.#uow.read((tx) => mapPage(tx.payments.list(filter), paymentDto));
  }

  get(id: number): PaymentDto {
    return this.#uow.read((tx) => paymentDto(found(tx.payments.get(id), "Payment", id)));
  }

  receive(actor: string, accountId: number, input: unknown): Promise<PaymentDto> {
    const request = parse(receiveRequest, input);
    return this.#uow.write(actor, (tx) => {
      accountWith(tx, accountId);
      const payment = tx.payments.add(Payment.receive(accountId, request, tx.actor, tx.now));
      updateOverdue(tx, accountId);
      return paymentDto(payment);
    });
  }

  /** Takes back a payment that the bank returned. */
  reverse(actor: string, id: number, input: unknown): Promise<PaymentDto> {
    const { reason } = parse(reverseRequest, input);
    return this.#uow.write(actor, (tx) => {
      const payment = found(tx.payments.get(id), "Payment", id);
      payment.reverse(reason);
      updateOverdue(tx, payment.state.accountId);
      return paymentDto(payment);
    });
  }
}

function updateOverdue(tx: Tx, accountId: number): void {
  tx.save();
  accountWith(tx, accountId).setOverdue(overdueOf(totalsOf(tx, accountId)), tx.now);
}

function paymentDto(payment: Payment): PaymentDto {
  const { version: _version, ...state } = payment.state;
  return { ...state, id: payment.id };
}
