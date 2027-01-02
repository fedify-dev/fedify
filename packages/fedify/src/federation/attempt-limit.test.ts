import { test } from "@fedify/fixture";
import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import {
  readAttemptBudget,
  readFanoutMaxAttempts,
  validateForwardAttemptOptions,
  validateSendAttemptOptions,
} from "./attempt-limit.ts";
import type { FanoutMessage, OutboxMessage } from "./queue.ts";

const NOT_A_NUMBER = "maxAttempts must be a number.";
const OUT_OF_RANGE = "maxAttempts must be a positive safe integer.";
const IMMEDIATE =
  "immediate must be false or omitted when maxAttempts is " + "specified.";
const NO_QUEUE =
  "maxAttempts requires an outbox queue; configure the queue " +
  "option of createFederation().";

function assertThrows(
  operation: () => unknown,
  type: typeof TypeError | typeof RangeError,
  message: string,
): void {
  throws(operation, (error) => {
    strictEqual(Object.getPrototypeOf(error), type.prototype);
    strictEqual((error as Error).message, message);
    return true;
  });
}

test("validateSendAttemptOptions() accepts sends with and without a limit", () => {
  for (const options of [undefined, null, {}, { maxAttempts: undefined }]) {
    strictEqual(validateSendAttemptOptions(options, true), undefined);
    // Nothing is checked without a limit, not even the queue:
    strictEqual(validateSendAttemptOptions(options, false), undefined);
  }
  // Without a limit, immediate keeps its current meaning:
  strictEqual(
    validateSendAttemptOptions({ immediate: true }, false),
    undefined,
  );
  strictEqual(
    validateSendAttemptOptions(
      { immediate: "yes", maxAttempts: undefined },
      true,
    ),
    undefined,
  );
  strictEqual(validateSendAttemptOptions({ maxAttempts: 1 }, true), 1);
  strictEqual(validateSendAttemptOptions({ maxAttempts: 3 }, true), 3);
  strictEqual(
    validateSendAttemptOptions({ maxAttempts: Number.MAX_SAFE_INTEGER }, true),
    Number.MAX_SAFE_INTEGER,
  );
  strictEqual(
    validateSendAttemptOptions({ maxAttempts: 2, immediate: false }, true),
    2,
  );
  strictEqual(
    validateSendAttemptOptions({ maxAttempts: 2, immediate: undefined }, true),
    2,
  );
});

test("validateSendAttemptOptions() rejects invalid limits in order", () => {
  for (const maxAttempts of ["1", null, true, 1n, {}, [1]]) {
    assertThrows(
      () => validateSendAttemptOptions({ maxAttempts }, true),
      TypeError,
      NOT_A_NUMBER,
    );
  }
  for (const maxAttempts of [
    0,
    -0,
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    2 ** 53,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assertThrows(
      () => validateSendAttemptOptions({ maxAttempts }, true),
      RangeError,
      OUT_OF_RANGE,
    );
  }
  for (const immediate of [true, 0, null, "", "yes", 1]) {
    assertThrows(
      () => validateSendAttemptOptions({ maxAttempts: 1, immediate }, true),
      TypeError,
      IMMEDIATE,
    );
  }
  assertThrows(
    () => validateSendAttemptOptions({ maxAttempts: 1 }, false),
    TypeError,
    NO_QUEUE,
  );
  // The type of the limit is checked before its range, its range before
  // immediate, and immediate before the queue:
  assertThrows(
    () =>
      validateSendAttemptOptions({ maxAttempts: "0", immediate: true }, false),
    TypeError,
    NOT_A_NUMBER,
  );
  assertThrows(
    () =>
      validateSendAttemptOptions({ maxAttempts: 0, immediate: true }, false),
    RangeError,
    OUT_OF_RANGE,
  );
  assertThrows(
    () =>
      validateSendAttemptOptions({ maxAttempts: 1, immediate: true }, false),
    TypeError,
    IMMEDIATE,
  );
});

test("validateSendAttemptOptions() reads only what each check needs", () => {
  const reads: string[] = [];
  const throwing = (name: string) => ({
    get() {
      reads.push(name);
      throw new Error(`${name} must not be read.`);
    },
  });
  // A send without a limit does not read immediate:
  const unlimited = Object.defineProperty(
    { maxAttempts: undefined },
    "immediate",
    throwing("immediate"),
  );
  strictEqual(validateSendAttemptOptions(unlimited, false), undefined);
  // An invalid limit is reported before immediate is read:
  for (const [maxAttempts, type, message] of [
    ["1", TypeError, NOT_A_NUMBER],
    [0, RangeError, OUT_OF_RANGE],
  ] as const) {
    const invalid = Object.defineProperty(
      { maxAttempts },
      "immediate",
      throwing("immediate"),
    );
    assertThrows(
      () => validateSendAttemptOptions(invalid, true),
      type,
      message,
    );
  }
  deepStrictEqual(reads, []);
  // Each property is read once:
  let maxAttemptsReads = 0;
  let immediateReads = 0;
  const counted = {
    get maxAttempts() {
      maxAttemptsReads++;
      return 2;
    },
    get immediate() {
      immediateReads++;
      return false;
    },
  };
  strictEqual(validateSendAttemptOptions(counted, true), 2);
  strictEqual(maxAttemptsReads, 1);
  strictEqual(immediateReads, 1);
});

test("attempt limit validators accept callable options objects", () => {
  const options = Object.assign(() => {}, { maxAttempts: 2 });
  strictEqual(validateSendAttemptOptions(options, true), 2);
  assertThrows(
    () =>
      validateSendAttemptOptions(
        Object.assign(() => {}, { maxAttempts: 0 }),
        true,
      ),
    RangeError,
    OUT_OF_RANGE,
  );
  assertThrows(
    () => validateForwardAttemptOptions(options),
    TypeError,
    "maxAttempts is not supported by forwardActivity().",
  );
});

test("validateForwardAttemptOptions() rejects any limit", () => {
  for (const options of [undefined, null, {}, { maxAttempts: undefined }]) {
    validateForwardAttemptOptions(options);
  }
  for (const maxAttempts of [1, 0, null, "1", NaN]) {
    assertThrows(
      () => validateForwardAttemptOptions({ maxAttempts }),
      TypeError,
      "maxAttempts is not supported by forwardActivity().",
    );
  }
});

function outboxMessage(attemptBudget: unknown): OutboxMessage {
  return {
    type: "outbox",
    id: crypto.randomUUID(),
    baseUrl: "https://example.com",
    keys: [],
    activity: {},
    activityType: "https://www.w3.org/ns/activitystreams#Create",
    inbox: "https://remote.example/inbox",
    sharedInbox: false,
    started: new Date().toISOString(),
    attempt: 0,
    headers: {},
    traceContext: {},
    ...(attemptBudget === undefined
      ? {}
      : { attemptBudget: attemptBudget as OutboxMessage["attemptBudget"] }),
  };
}

test("readAttemptBudget() reads persisted budgets", () => {
  deepStrictEqual(readAttemptBudget(outboxMessage(undefined)), {
    kind: "unlimited",
  });
  // A message whose budget key is present but undefined is not malformed:
  deepStrictEqual(
    readAttemptBudget({
      ...outboxMessage(undefined),
      attemptBudget: undefined,
    }),
    { kind: "unlimited" },
  );
  deepStrictEqual(
    readAttemptBudget(outboxMessage({ maxAttempts: 3, consumedRounds: 0 })),
    { kind: "available", maxAttempts: 3, consumedRounds: 0 },
  );
  deepStrictEqual(
    readAttemptBudget(outboxMessage({ maxAttempts: 3, consumedRounds: 2 })),
    { kind: "available", maxAttempts: 3, consumedRounds: 2 },
  );
  deepStrictEqual(
    readAttemptBudget(outboxMessage({ maxAttempts: 3, consumedRounds: 3 })),
    { kind: "exhausted", maxAttempts: 3, consumedRounds: 3 },
  );
  deepStrictEqual(
    readAttemptBudget(outboxMessage({ maxAttempts: 1, consumedRounds: 1 })),
    { kind: "exhausted", maxAttempts: 1, consumedRounds: 1 },
  );
  deepStrictEqual(
    readAttemptBudget(
      outboxMessage({
        maxAttempts: Number.MAX_SAFE_INTEGER,
        consumedRounds: Number.MAX_SAFE_INTEGER - 1,
      }),
    ),
    {
      kind: "available",
      maxAttempts: Number.MAX_SAFE_INTEGER,
      consumedRounds: Number.MAX_SAFE_INTEGER - 1,
    },
  );
  // Budgets survive the JSON round trip that persistent queues make:
  const message = outboxMessage({ maxAttempts: 2, consumedRounds: 1 });
  deepStrictEqual(readAttemptBudget(JSON.parse(JSON.stringify(message))), {
    kind: "available",
    maxAttempts: 2,
    consumedRounds: 1,
  });
});

test("readAttemptBudget() rejects malformed budgets", () => {
  const malformed: readonly unknown[] = [
    null,
    1,
    "budget",
    true,
    [],
    [3, 0],
    {},
    { maxAttempts: 3 },
    { consumedRounds: 0 },
    { maxAttempts: null, consumedRounds: 0 },
    { maxAttempts: "3", consumedRounds: 0 },
    { maxAttempts: 0, consumedRounds: 0 },
    { maxAttempts: -1, consumedRounds: 0 },
    { maxAttempts: 1.5, consumedRounds: 0 },
    { maxAttempts: 2 ** 53, consumedRounds: 0 },
    { maxAttempts: 3, consumedRounds: null },
    { maxAttempts: 3, consumedRounds: "0" },
    { maxAttempts: 3, consumedRounds: -1 },
    { maxAttempts: 3, consumedRounds: 0.5 },
    { maxAttempts: 3, consumedRounds: 4 },
  ];
  for (const budget of malformed) {
    const state = readAttemptBudget(outboxMessage(budget));
    strictEqual(state.kind, "invalid", `${JSON.stringify(budget)}`);
    strictEqual(typeof (state as { reason?: unknown }).reason, "string");
  }
  // Values that JSON cannot carry become malformed after a round trip:
  const message = outboxMessage({ maxAttempts: NaN, consumedRounds: 0 });
  strictEqual(
    readAttemptBudget(JSON.parse(JSON.stringify(message))).kind,
    "invalid",
  );
});

function fanoutMessage(maxAttempts: unknown): FanoutMessage {
  return {
    type: "fanout",
    id: crypto.randomUUID(),
    baseUrl: "https://example.com",
    keys: [],
    inboxes: {},
    activity: {},
    activityType: "https://www.w3.org/ns/activitystreams#Create",
    traceContext: {},
    ...(maxAttempts === undefined
      ? {}
      : { maxAttempts: maxAttempts as number }),
  };
}

test("readFanoutMaxAttempts() reads persisted limits", () => {
  deepStrictEqual(readFanoutMaxAttempts(fanoutMessage(undefined)), {
    kind: "unlimited",
  });
  deepStrictEqual(readFanoutMaxAttempts(fanoutMessage(1)), {
    kind: "limited",
    maxAttempts: 1,
  });
  deepStrictEqual(
    readFanoutMaxAttempts(fanoutMessage(Number.MAX_SAFE_INTEGER)),
    { kind: "limited", maxAttempts: Number.MAX_SAFE_INTEGER },
  );
  for (const maxAttempts of [null, "1", 0, -1, 1.5, 2 ** 53, {}, []]) {
    const limit = readFanoutMaxAttempts(fanoutMessage(maxAttempts));
    strictEqual(limit.kind, "invalid", `${JSON.stringify(maxAttempts)}`);
    strictEqual(typeof (limit as { reason?: unknown }).reason, "string");
  }
});
