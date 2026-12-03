import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";

export const PaymentStatuses = ["Received", "Reversed"] as const;
export type PaymentStatus = (typeof PaymentStatuses)[number];

export interface PaymentDetails {
  amount: number;
  receivedOn: DateOnly;
  reference: string | null;
}

export interface PaymentState extends PaymentDetails {
  id: number;
  version: number;
  accountId: number;
  status: PaymentStatus;
  recordedBy: string;
  reverseReason: string | null;
}

export class Payment extends AggregateRoot {
  static readonly MaxAmount = 10_000_000;
  static readonly TextMaxLength = 200;
  static readonly Transitions = new StatusTransitions<PaymentStatus>("Payment").allow("Received", "Reversed");

  readonly state: Readonly<PaymentState>;
  readonly #state: PaymentState;

  private constructor(state: PaymentState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static receive(accountId: number, details: PaymentDetails, actor: string, now: Date): Payment {
    const { amount, receivedOn, reference } = details;
    if (receivedOn > dateOf(now)) {
      throw new BusinessRuleError("date_in_future", `${receivedOn} is still to come.`);
    }
    return new Payment({
      id: 0,
      version: 0,
      accountId,
      amount: Guard.range(amount, "Amount", 0.01, Payment.MaxAmount),
      receivedOn,
      reference: Guard.optionalText(reference, "Reference", Payment.TextMaxLength),
      status: "Received",
      recordedBy: actor,
      reverseReason: null,
    });
  }

  static restore(state: PaymentState): Payment {
    return new Payment(state);
  }

  reverse(reason: string): void {
    const reverseReason = Guard.text(reason, "Reason", Payment.TextMaxLength);
    Payment.Transitions.ensureCanTransition(this.#state.status, "Reversed");
    Object.assign(this.#state, { status: "Reversed", reverseReason });
  }
}
