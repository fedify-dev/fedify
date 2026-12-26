/**
 * Validation and bookkeeping for sends that limit their automatic outbox
 * retries through the `maxAttempts` option.  Everything here is pure, so the
 * public entry points, the producers, and the queue workers share one set of
 * rules.
 * @module
 * @internal
 */
import type { FanoutMessage, OutboxMessage } from "./queue.ts";

/**
 * Validates the attempt limit options of a `sendActivity()` call.
 *
 * Nothing is checked when `maxAttempts` is `undefined`.  Otherwise the checks
 * run in this order, so that the first failing one decides the error: the
 * type of `maxAttempts`, its range, its compatibility with `immediate`, and
 * whether an outbox queue is configured.
 * @param options The options given to `sendActivity()`, which can be any
 *                value when the caller is not type-checked.
 * @param outboxQueueConfigured Whether the federation has an outbox queue.
 * @returns The validated limit, or `undefined` for a send that does not limit
 *          its retries.
 * @throws {TypeError} When `maxAttempts` is not a number, is combined with
 *                     an `immediate` value other than `false` or `undefined`,
 *                     or there is no outbox queue.
 * @throws {RangeError} When `maxAttempts` is not a positive safe integer.
 */
export function validateSendAttemptOptions(
  options: unknown,
  outboxQueueConfigured: boolean,
): number | undefined {
  if (!isOptionsObject(options)) return undefined;
  // Each property is read once, and immediate only when the limit needs it,
  // so that sends without a limit do not touch it:
  const maxAttempts = (options as { readonly maxAttempts?: unknown })
    .maxAttempts;
  if (maxAttempts === undefined) return undefined;
  if (typeof maxAttempts !== "number") {
    throw new TypeError("maxAttempts must be a number.");
  }
  if (!isPositiveSafeInteger(maxAttempts)) {
    throw new RangeError("maxAttempts must be a positive safe integer.");
  }
  const immediate = (options as { readonly immediate?: unknown }).immediate;
  if (immediate !== undefined && immediate !== false) {
    throw new TypeError(
      "immediate must be false or omitted when maxAttempts is specified.",
    );
  }
  if (!outboxQueueConfigured) {
    throw new TypeError(
      "maxAttempts requires an outbox queue; configure the queue option of " +
        "createFederation().",
    );
  }
  return maxAttempts;
}

/**
 * Rejects an attempt limit given to `forwardActivity()`, which delivers an
 * activity on behalf of another server and so does not limit its retries.
 * Any value other than `undefined`, including `null`, is rejected.
 * @param options The options given to `forwardActivity()`.
 * @throws {TypeError} When `maxAttempts` is not `undefined`.
 */
export function validateForwardAttemptOptions(options: unknown): void {
  if (!isOptionsObject(options)) return;
  if (
    (options as { readonly maxAttempts?: unknown }).maxAttempts !== undefined
  ) {
    throw new TypeError("maxAttempts is not supported by forwardActivity().");
  }
}

/** The attempt budget of a queued outbox message, as a worker reads it. */
export type AttemptBudgetState =
  /** The send does not limit its retries, or the message predates limits. */
  | { readonly kind: "unlimited" }
  /** The delivery may use another round. */
  | {
      readonly kind: "available";
      readonly maxAttempts: number;
      readonly consumedRounds: number;
    }
  /** The delivery has already used every round its send allows. */
  | {
      readonly kind: "exhausted";
      readonly maxAttempts: number;
      readonly consumedRounds: number;
    }
  /** The persisted budget is malformed, so it cannot be trusted. */
  | { readonly kind: "invalid"; readonly reason: string };

/**
 * Reads and validates the persisted attempt budget of an outbox message.
 * Queue backends round-trip messages through serialization, and messages
 * may come from other Fedify versions, so the budget is checked as untrusted
 * input rather than by its declared type.
 * @param message The queued outbox message.
 * @returns The state of the message's attempt budget.
 */
export function readAttemptBudget(message: OutboxMessage): AttemptBudgetState {
  const budget: unknown = message.attemptBudget;
  if (budget === undefined) return { kind: "unlimited" };
  if (!isObject(budget) || Array.isArray(budget)) {
    return { kind: "invalid", reason: "attemptBudget is not an object." };
  }
  const { maxAttempts, consumedRounds } = budget as {
    readonly maxAttempts?: unknown;
    readonly consumedRounds?: unknown;
  };
  if (!isPositiveSafeInteger(maxAttempts)) {
    return {
      kind: "invalid",
      reason: "attemptBudget.maxAttempts is not a positive safe integer.",
    };
  }
  if (!isNonNegativeSafeInteger(consumedRounds)) {
    return {
      kind: "invalid",
      reason:
        "attemptBudget.consumedRounds is not a non-negative safe integer.",
    };
  }
  if (consumedRounds > maxAttempts) {
    return {
      kind: "invalid",
      reason: "attemptBudget.consumedRounds exceeds attemptBudget.maxAttempts.",
    };
  }
  return {
    kind: consumedRounds === maxAttempts ? "exhausted" : "available",
    maxAttempts,
    consumedRounds,
  };
}

/** The attempt limit of a queued fanout message, as a worker reads it. */
export type FanoutAttemptLimit =
  | { readonly kind: "unlimited" }
  | { readonly kind: "limited"; readonly maxAttempts: number }
  | { readonly kind: "invalid"; readonly reason: string };

/**
 * Reads and validates the persisted attempt limit of a fanout message.
 * Only `undefined` means the send does not limit its retries; any other value
 * that is not a positive safe integer, including `null`, is invalid.
 * @param message The queued fanout message.
 * @returns The attempt limit to give every outbox message of the fanout.
 */
export function readFanoutMaxAttempts(
  message: FanoutMessage,
): FanoutAttemptLimit {
  const maxAttempts: unknown = message.maxAttempts;
  if (maxAttempts === undefined) return { kind: "unlimited" };
  if (!isPositiveSafeInteger(maxAttempts)) {
    return {
      kind: "invalid",
      reason: "maxAttempts is not a positive safe integer.",
    };
  }
  return { kind: "limited", maxAttempts };
}

/** Options can be any object, including a function, as a property bag. */
function isOptionsObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
