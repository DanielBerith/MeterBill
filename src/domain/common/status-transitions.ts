import { InvalidStatusTransitionError } from "./errors.js";

export class StatusTransitions<S extends string> {
  readonly #entityName: string;
  readonly #allowed = new Map<S, readonly S[]>();

  constructor(entityName: string) {
    this.#entityName = entityName;
  }

  allow(from: S, ...to: S[]): this {
    this.#allowed.set(from, to);
    return this;
  }

  ensureCanTransition(from: S, to: S): void {
    if (!this.#allowed.get(from)?.includes(to)) {
      throw new InvalidStatusTransitionError(this.#entityName, from, to);
    }
  }
}
