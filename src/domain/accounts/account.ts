import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";

export const AccountStatuses = ["Active", "Closed"] as const;
export type AccountStatus = (typeof AccountStatuses)[number];

export interface AccountState {
  id: number;
  version: number;
  code: string;
  name: string;
  status: AccountStatus;
  openedOn: DateOnly;
  closedOn: DateOnly | null;
  isOverdue: boolean;
}

export interface AccountOverdue extends DomainEvent {
  readonly type: "AccountOverdue";
  readonly accountId: number;
  readonly accountCode: string;
  readonly amount: number;
}

export class Account extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly Transitions = new StatusTransitions<AccountStatus>("Account").allow("Active", "Closed");

  readonly state: Readonly<AccountState>;
  readonly #state: AccountState;

  private constructor(state: AccountState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static open(code: string, name: string, now: Date): Account {
    return new Account({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Account.CodeMaxLength),
      name: Guard.text(name, "Name", Account.NameMaxLength),
      status: "Active",
      openedOn: dateOf(now),
      closedOn: null,
      isOverdue: false,
    });
  }

  static restore(state: AccountState): Account {
    return new Account(state);
  }

  get code(): string {
    return this.#state.code;
  }

  rename(name: string): void {
    this.#state.name = Guard.text(name, "Name", Account.NameMaxLength);
  }

  close(activeMeters: number, now: Date): void {
    Account.Transitions.ensureCanTransition(this.#state.status, "Closed");
    if (activeMeters > 0) {
      throw new BusinessRuleError("meters_active", `Account ${this.code} still has active meters: ${activeMeters}.`);
    }
    Object.assign(this.#state, { status: "Closed", closedOn: dateOf(now) });
  }

  ensureActive(): void {
    if (this.#state.status !== "Active") {
      throw new BusinessRuleError("account_closed", `Account ${this.code} is closed.`);
    }
  }

  /** Remembers whether something is overdue, and announces it when that is new. */
  setOverdue(amount: number, now: Date): void {
    const isOverdue = amount > 0;
    if (isOverdue && !this.#state.isOverdue) {
      this.raise((): AccountOverdue => ({
        type: "AccountOverdue",
        occurredAt: now,
        accountId: this.id,
        accountCode: this.code,
        amount,
      }));
    }
    this.#state.isOverdue = isOverdue;
  }
}
