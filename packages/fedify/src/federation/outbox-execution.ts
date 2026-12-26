/**
 * Per-execution bookkeeping of an outbox worker, which a send that limits its
 * automatic retries needs in order to keep a failure after a used delivery
 * round from being delivered again by the queue.
 * @module
 * @internal
 */
import type { AttemptBudgetState } from "./attempt-limit.ts";
import type { OutboundWorkerObservation } from "./outbound-observation.ts";
import type {
  OutboundWorkerAction,
  OutboundWorkerPreparationDiagnostic,
} from "./outbound-report.ts";
import type { OutboxAttemptBudget } from "./queue.ts";

/** The state of one execution of an outbox message. */
export interface OutboxExecutionState {
  /** Whether the message limits its attempts and has a round left. */
  readonly limited: boolean;
  /**
   * The budget the message carries, if it limits its attempts and has a
   * round left.
   */
  readonly budget?: OutboxAttemptBudget;
  /** Whether this execution used a delivery round of the budget. */
  consumed: boolean;
  /**
   * Whether the obligation of this execution to deliver the activity has
   * ended: `"delivered"` once a final response succeeded, `"continued"` once
   * the next round or a held message was enqueued, and `"terminal"` once
   * every route was abandoned or dropped.
   */
  settled: "none" | "delivered" | "continued" | "terminal";
}

/**
 * Creates the state of an execution of an outbox message.
 * @param budget The attempt budget the message carries.
 */
export function createOutboxExecutionState(
  budget: AttemptBudgetState,
): OutboxExecutionState {
  return budget.kind === "available"
    ? {
        limited: true,
        budget: {
          maxAttempts: budget.maxAttempts,
          consumedRounds: budget.consumedRounds,
        },
        consumed: false,
        settled: "none",
      }
    : { limited: false, consumed: false, settled: "none" };
}

/**
 * Returns the budget a continuation of the execution carries: the used round
 * is counted only if the execution used one, so that a continuation of a
 * round that sent nothing keeps its budget.
 * @param state The state of the execution.
 * @returns The budget to write into a continuation, or `undefined` to keep
 *          the one the message already carries.
 */
export function getContinuationBudget(
  state: OutboxExecutionState,
): OutboxAttemptBudget | undefined {
  if (state.budget == null || !state.consumed) return undefined;
  return {
    maxAttempts: state.budget.maxAttempts,
    consumedRounds: state.budget.consumedRounds + 1,
  };
}

/**
 * Whether the round the execution used was the last one its budget allows.
 * @param state The state of the execution.
 */
export function isLastRound(state: OutboxExecutionState): boolean {
  return (
    state.budget != null &&
    state.consumed &&
    state.budget.consumedRounds + 1 >= state.budget.maxAttempts
  );
}

/**
 * Tracks which routes of an outbox message still await delivery, and whether
 * a queue operation was submitted, so that a contained failure is recorded
 * exactly once and never for a route that already ended.
 */
export class OutboxRouteTracker<TContextData> {
  readonly #state: OutboxExecutionState;
  readonly #worker: OutboundWorkerObservation<TContextData> | undefined;
  readonly #pending: Set<string>;
  #submitted = false;

  /**
   * @param state The state of the execution.
   * @param worker The worker observation, if a worker observer is registered.
   * @param routes Every route of the message.
   */
  constructor(
    state: OutboxExecutionState,
    worker: OutboundWorkerObservation<TContextData> | undefined,
    routes: readonly string[],
  ) {
    this.#state = state;
    this.#worker = worker;
    this.#pending = new Set(routes);
  }

  /** The routes that have not ended yet, in the order of the message. */
  get pending(): readonly string[] {
    return [...this.#pending];
  }

  /** Whether a queue operation was submitted in this execution. */
  get submitted(): boolean {
    return this.#submitted;
  }

  /**
   * Abandons the given routes, recording the abandonment if a worker observer
   * is registered.  The execution ends once no route is left.
   * @param reason Why the routes are abandoned.
   * @param inboxUrls The routes to report as abandoned.
   * @param preparationFailures The preparation failures to report.
   * @param routes The routes to end, if they are spelled differently from
   *               `inboxUrls`, e.g., the unparsed inbox of the message.
   */
  abandon(
    reason: Exclude<
      Extract<OutboundWorkerAction, { type: "abandoned" }>["reason"],
      "continuation-failed"
    >,
    inboxUrls: readonly string[],
    preparationFailures?: readonly OutboundWorkerPreparationDiagnostic[],
    routes: readonly string[] = inboxUrls,
  ): void {
    for (const route of routes) this.#pending.delete(route);
    if (this.#pending.size < 1 && this.#state.settled === "none") {
      this.#state.settled = "terminal";
    }
    this.#worker?.abandon(reason, inboxUrls, preparationFailures);
  }

  /**
   * Abandons the given routes because the next round could not be
   * scheduled, recording the error if a worker observer is registered.
   */
  abandonContinuation(
    inboxUrls: readonly string[],
    preparationFailures: readonly OutboundWorkerPreparationDiagnostic[],
    error: unknown,
  ): void {
    for (const inboxUrl of inboxUrls) this.#pending.delete(inboxUrl);
    if (this.#pending.size < 1 && this.#state.settled === "none") {
      this.#state.settled = "terminal";
    }
    this.#worker?.abandon(
      "continuation-failed",
      inboxUrls,
      preparationFailures,
      error,
    );
  }

  /** Ends every route, as the activity was delivered. */
  delivered(): void {
    this.#pending.clear();
    if (this.#state.settled === "none") this.#state.settled = "delivered";
  }

  /**
   * Wraps a queue operation that does not continue the delivery, such as a
   * drop, so that entering it marks it as submitted: its failure is then
   * recorded by the operation's observation rather than as an abandonment.
   * @param operation The queue operation.
   * @returns The wrapped operation.
   */
  submission(operation: () => Promise<void>): () => Promise<void> {
    return () => {
      this.#submitted = true;
      return operation();
    };
  }

  /**
   * Wraps a queue operation so that entering it marks it as submitted, and
   * its success ends the execution as continued.
   * @param operation The queue operation, such as an enqueue.
   * @returns The wrapped operation.
   */
  continuation(operation: () => Promise<void>): () => Promise<void> {
    return async () => {
      this.#submitted = true;
      await operation();
      if (this.#state.settled === "none") this.#state.settled = "continued";
    };
  }
}

/**
 * Converts an error to a string for a span status, without throwing for
 * values such as `Object.create(null)` that cannot be converted.
 * @param error The error to describe.
 */
export function describeError(error: unknown): string {
  try {
    return String(error);
  } catch {
    return "An error that cannot be converted to a string.";
  }
}
